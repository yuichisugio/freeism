import type { Server } from "node:http";

import BigNumber from "bignumber.js";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import { exportJWK, generateKeyPair, SignJWT, UnsecuredJWT } from "jose";
import { nanoid } from "nanoid";

import {
  ACCOUNTS_USERS,
  CRITERIA,
  type Criterion,
  POINT_PACKAGES,
  type PointPackage,
  POINTS_ACCOUNTS,
  SAMPLE_USERS,
} from "../fixtures/sample-accounts.ts";
import { serveLocally } from "./http-server.ts";
import { ACCOUNTS_ORIGIN, LOGIN_ORIGIN, POINTS_ORIGIN } from "./local-env.ts";

/**
 * 画面を動かすための、Google・GitHub・Points・Accountsの偽のサーバー。
 * 認可の画面では、パスワードなしで本人を選ぶ。
 * 署名とDPoPの検証は、Workerのテストの`FakeOAuthServer`で確かめるため、ここでは行わない。
 * @see ../../../backend/test/support/oauth-server.ts
 */

/** 認可の画面で選ぶ本人。 */
interface Identity {
  sub: string;
  name: string;
  note?: string;
}

const signingKeys = await generateKeyPair("EdDSA", { crv: "Ed25519" });

/** 偽のサーバーをすべて起動し、止める関数を返す。 */
export async function startExternalServices(): Promise<() => Promise<void>> {
  const servers = await Promise.all([
    serve(LOGIN_ORIGIN, createLoginProviders()),
    serve(POINTS_ORIGIN, createPoints()),
    serve(ACCOUNTS_ORIGIN, createAccounts()),
  ]);
  return async () => {
    await Promise.all(servers.map((server) => server[Symbol.asyncDispose]()));
  };
}

function serve(origin: string, app: Hono): Promise<Server> {
  return serveLocally(Number(new URL(origin).port), (request) => app.fetch(request));
}

// --------------------------------------------------

/** GoogleとGitHub。トークンと本人情報のURLは、`local-fetch.ts`が書き換える先と合わせる。 */
function createLoginProviders(): Hono {
  const app = new Hono();
  app.get("/google/authorize", (c) =>
    renderAuthorization(c, {
      service: "Google",
      identities: SAMPLE_USERS.map(({ userId, name, note }) => ({
        sub: `google-${userId}`,
        name,
        note,
      })),
      createSubject: () => `google-new-${nanoid()}`,
    }),
  );
  app.post("/oauth2.googleapis.com/token", async (c) => {
    const { sub } = await readCode(c);
    const idToken = new UnsecuredJWT({
      sub,
      email: `${sub}@example.com`,
      email_verified: true,
      name: "保存されない名前",
    })
      .setIssuer("https://accounts.google.com")
      .setIssuedAt()
      .setExpirationTime("1h")
      .encode();
    return c.json({ access_token: sub, id_token: idToken, token_type: "Bearer", expires_in: 3600 });
  });

  app.get("/github/authorize", (c) =>
    renderAuthorization(c, {
      service: "GitHub",
      identities: SAMPLE_USERS.flatMap((user) =>
        "gitHubId" in user
          ? [{ sub: String(user.gitHubId), name: user.name, note: user.note }]
          : [],
      ),
      createSubject: () => String(Math.floor(Math.random() * 1e9) + 1e6),
    }),
  );
  app.post("/github.com/login/oauth/access_token", async (c) => {
    const { sub } = await readCode(c);
    return c.json({ access_token: sub, token_type: "bearer", scope: "read:user,user:email" });
  });
  app.get("/api.github.com/user", (c) => {
    const id = Number(c.req.header("Authorization")!.replace(/^\S+ /, ""));
    return c.json({ id, login: `user-${id}`, name: "保存されない名前", email: null });
  });
  app.get("/api.github.com/user/emails", (c) =>
    c.json([{ email: "github@example.com", primary: true, verified: true }]),
  );
  return app;
}

// --------------------------------------------------

/** Points。残高は起動のたびに初めの値へ戻り、一括精算で減る。 */
function createPoints(): Hono {
  const app = createOAuthServer(POINTS_ORIGIN, {
    service: "Points",
    identities: POINTS_ACCOUNTS,
  });
  const balances = new Map(
    POINTS_ACCOUNTS.map(({ sub, balances: initial }) => [
      sub,
      new Map(initial.map(({ criterion, balance }) => [criterion.id, new BigNumber(balance)])),
    ]),
  );
  const debits = new Map<string, string>();
  const criteria = new Map<string, Criterion>(
    Object.values(CRITERIA).map((criterion) => [criterion.id, criterion]),
  );

  app.on("QUERY", "/api/v1/me/point-balances", (c) => {
    const entries = [...(balances.get(readSubject(c)) ?? [])];
    const data = entries.map(([id, balance]) => {
      const { name, status, minimumUnit } = criteria.get(id)!;
      return { evaluationCriterionId: id, name, status, minimumUnit, balance: balance.toFixed() };
    });
    return succeed(
      c,
      data.toSorted((a, b) => (a.evaluationCriterionId < b.evaluationCriterionId ? -1 : 1)),
    );
  });

  app.on("QUERY", "/api/v1/search", async (c) => {
    const {
      q = "",
      page,
      pageSize,
    } = await c.req.json<{ q?: string; page: number; pageSize: number }>();
    const items = [
      ...POINT_PACKAGES.map(describePackage),
      ...[...criteria.values()].map(describeCriterion),
    ].filter(
      ({ name, status }) => status === "ACTIVE" && name.toLowerCase().includes(q.toLowerCase()),
    );
    const start = (page - 1) * pageSize;
    return succeed(c, items.slice(start, start + pageSize), {
      page,
      pageSize,
      hasNext: items.length > start + pageSize,
    });
  });

  app.on("QUERY", "/api/v1/point-packages/:id", (c) => {
    const item = POINT_PACKAGES.find(({ id }) => id === c.req.param("id"));
    return item
      ? succeed(c, {
          ...describePackage(item),
          calculation: item.components.map(describeComponent),
        })
      : fail(c, 404, "RESOURCE_NOT_FOUND");
  });
  app.on("QUERY", "/api/v1/evaluation-criteria/:id", (c) => {
    const criterion = criteria.get(c.req.param("id")!);
    return criterion
      ? succeed(c, {
          ...describeCriterion(criterion),
          calculation: [describeComponent({ criterion, weight: 1 })],
        })
      : fail(c, 404, "RESOURCE_NOT_FOUND");
  });

  app.post("/api/v1/settlement-debits", async (c) => {
    const idempotencyKey = c.req.header("Idempotency-Key")!;
    const { winners } = await c.req.json<{
      winners: {
        accessToken: string;
        components: { evaluationCriterionId: string; requiredAmount: string }[];
      }[];
    }>();
    const debitedAt = debits.get(idempotencyKey);
    if (debitedAt) return succeed(c, { status: "DEBITED", debitedAt });

    const requested = winners.flatMap(({ components }) =>
      components.map(({ evaluationCriterionId }) => criteria.get(evaluationCriterionId)),
    );
    if (requested.includes(undefined)) return fail(c, 404, "RESOURCE_NOT_FOUND");
    if (requested.some((criterion) => criterion!.status === "INACTIVE")) {
      return fail(c, 409, "EVALUATION_CRITERION_INACTIVE");
    }
    const payments = winners.map(({ accessToken, components }) => ({
      balance: balances.get(toSubject(accessToken)) ?? new Map<string, BigNumber>(),
      components,
    }));
    const rejectedWinners = payments.flatMap(({ balance, components }, index) =>
      components.some(({ evaluationCriterionId, requiredAmount }) =>
        new BigNumber(requiredAmount).gt(balance.get(evaluationCriterionId) ?? 0),
      )
        ? [{ index, reason: "INSUFFICIENT_BALANCE" }]
        : [],
    );
    if (rejectedWinners.length > 0) {
      return fail(c, 409, "INSUFFICIENT_BALANCE", { rejectedWinners });
    }
    for (const { balance, components } of payments) {
      for (const { evaluationCriterionId, requiredAmount } of components) {
        balance.set(
          evaluationCriterionId,
          (balance.get(evaluationCriterionId) ?? new BigNumber(0)).minus(requiredAmount),
        );
      }
    }
    const now = new Date().toISOString();
    debits.set(idempotencyKey, now);
    return succeed(c, { status: "DEBITED", debitedAt: now });
  });
  return app;
}

const PUBLISHED_AT = "2026-10-01T00:00:00.000Z";

function describePackage({ id, name, isPublic, status }: PointPackage) {
  return {
    type: "POINT_PACKAGE",
    id,
    name,
    isPublic,
    status,
    editable: false,
    description: "偽のPointsのポイントパッケージ",
    createdAt: PUBLISHED_AT,
    minimumUnit: null,
    transferEnabled: null,
    exchangeEnabled: null,
    buyNowEnabled: null,
    autoDistributionMode: null,
  };
}

function describeCriterion({ id, name, isPublic, status, minimumUnit, buyNowEnabled }: Criterion) {
  return {
    type: "EVALUATION_CRITERION",
    id,
    name,
    isPublic,
    status,
    editable: false,
    description: null,
    createdAt: PUBLISHED_AT,
    minimumUnit,
    transferEnabled: true,
    exchangeEnabled: true,
    buyNowEnabled,
    autoDistributionMode: "OWN_SHARE",
  };
}

function describeComponent({ criterion, weight }: PointPackage["components"][number]) {
  const { id, name, isPublic, status, minimumUnit, buyNowEnabled } = criterion;
  return {
    evaluationCriterionId: id,
    weight,
    minimumUnit,
    status,
    buyNowEnabled,
    isPublic,
    anonymized: false,
    name,
  };
}

function succeed(c: Context, data: unknown, meta?: object) {
  return c.json({ data, meta: { requestId: `req_${nanoid()}`, ...meta } });
}

function fail(c: Context, status: 404 | 409, code: string, extension?: object) {
  return c.json(
    { type: "about:blank", title: code, status, code, requestId: `req_${nanoid()}`, ...extension },
    status,
    { "Content-Type": "application/problem+json" },
  );
}

// --------------------------------------------------

/** Accounts。 */
function createAccounts(): Hono {
  const app = createOAuthServer(ACCOUNTS_ORIGIN, {
    service: "Accounts",
    identities: ACCOUNTS_USERS,
  });
  app.on("QUERY", "/api/v1/external-accounts", async (c) => {
    const { accountsUserId } = await c.req.json<{ accountsUserId: string }>();
    const user = ACCOUNTS_USERS.find(({ sub }) => sub === accountsUserId);
    return user?.externalAccounts.length
      ? c.json({ externalAccounts: user.externalAccounts })
      : c.json({ errors: [{ code: "RESOURCE_NOT_FOUND" }] }, 404);
  });
  return app;
}

// --------------------------------------------------

/** PointsとAccountsに共通の、OpenID Connectの認可サーバー。 */
function createOAuthServer(
  origin: string,
  { service, identities }: { service: string; identities: Identity[] },
): Hono {
  const app = new Hono();
  app.get("/.well-known/openid-configuration", (c) =>
    c.json({
      issuer: origin,
      authorization_endpoint: `${origin}/api/auth/oauth2/authorize`,
      token_endpoint: `${origin}/api/auth/oauth2/token`,
      jwks_uri: `${origin}/api/auth/jwks`,
      id_token_signing_alg_values_supported: ["EdDSA"],
    }),
  );
  app.get("/api/auth/jwks", async (c) =>
    c.json({ keys: [{ ...(await exportJWK(signingKeys.publicKey)), alg: "EdDSA", kid: "local" }] }),
  );
  app.get("/api/auth/oauth2/authorize", (c) =>
    renderAuthorization(c, {
      service,
      identities,
      createSubject: () => `${service.toLowerCase()}-new-${nanoid()}`,
    }),
  );
  app.post("/api/auth/oauth2/token", async (c) => {
    const form = await c.req.parseBody<Record<string, string>>();
    const response = { token_type: "DPoP", expires_in: 900 };
    if (form.grant_type === "client_credentials") {
      return c.json({ ...response, access_token: toAccessToken("client"), scope: form.scope });
    }
    if (form.grant_type === "refresh_token") {
      const sub = toSubject(form.refresh_token!);
      return c.json({ ...response, ...createTokens(sub), scope: form.scope });
    }
    const { sub, nonce, scope } = decodeCode(form.code!);
    const idToken = await new SignJWT({ sub, ...(nonce && { nonce }) })
      .setProtectedHeader({ alg: "EdDSA", kid: "local" })
      .setIssuer(origin)
      .setAudience(form.client_id!)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(signingKeys.privateKey);
    return c.json({ ...response, ...createTokens(sub), id_token: idToken, scope });
  });
  return app;
}

/** 本人の`sub`から決まるトークン。サーバーを起動し直しても、D1のトークンが使える。 */
export function createTokens(sub: string) {
  return { access_token: toAccessToken(sub), refresh_token: `refresh.${sub}` };
}

function toAccessToken(sub: string): string {
  return `access.${sub}`;
}

function toSubject(token: string): string {
  return token.slice(token.indexOf(".") + 1);
}

function readSubject(c: Context): string {
  return toSubject(c.req.header("Authorization")!.replace(/^DPoP /, ""));
}

// --------------------------------------------------

/** 認可コードに入れる、選んだ本人と認可の要求。 */
interface Grant {
  sub: string;
  scope: string;
  nonce: string;
}

function encodeCode(grant: Grant): string {
  return Buffer.from(JSON.stringify(grant)).toString("base64url");
}

function decodeCode(code: string): Grant {
  return JSON.parse(Buffer.from(code, "base64url").toString());
}

async function readCode(c: Context): Promise<Grant> {
  const { code } = await c.req.parseBody<{ code: string }>();
  return decodeCode(code);
}

/**
 * 本人を選ぶ画面を返す。
 * 選ぶと、認可コードを付けて`redirect_uri`へ戻る。
 * `return_origin`があれば、そのoriginへ戻す。
 */
function renderAuthorization(
  c: Context,
  {
    service,
    identities,
    createSubject,
  }: { service: string; identities: readonly Identity[]; createSubject: () => string },
) {
  const query = c.req.query();
  const toCallbackUrl = (parameters: Record<string, string>): string => {
    const callback = new URL(query.redirect_uri!);
    const url = new URL(callback.pathname, query.return_origin ?? callback.origin);
    url.search = new URLSearchParams({ ...parameters, state: query.state! }).toString();
    return url.href;
  };
  const approve = (sub: string) =>
    toCallbackUrl({
      code: encodeCode({ sub, scope: query.scope ?? "", nonce: query.nonce ?? "" }),
    });
  return c.html(
    html`<!doctype html>
      <html lang="ja">
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width" />
        <title>偽の${service}</title>
        <style>
          body {
            max-width: 40rem;
            margin: 2rem auto;
            padding: 0 1rem;
            font-family: system-ui;
            line-height: 1.8;
          }
        </style>
        <h1>偽の${service}：本人を選ぶ</h1>
        <ul>
          ${identities.map(
            ({ sub, name, note }) =>
              html`<li><a data-sub="${sub}" href="${approve(sub)}">${name}</a> ${note ?? ""}</li>`,
          )}
          <li><a data-sub="new" href="${approve(createSubject())}">新しい本人</a></li>
          <li>
            <a data-sub="deny" href="${toCallbackUrl({ error: "access_denied" })}">拒否する</a>
          </li>
        </ul>
      </html>`,
  );
}
