import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { decodeBase64Url, encodeBase64Url } from "../../infrastructure/accounts/base64url";
import { CountingD1Database } from "../../infrastructure/db/counting-d1-database";
import { createDpopTestProof, generateDpopTestKey } from "../../test/support/dpop";
import { sendJson } from "../../test/support/evaluation-criteria";
import {
  authorizeDpopAccess,
  consentIdOf,
  type DpopAccess,
  routeAppOriginToWorker,
} from "../../test/support/oauth-clients";
import { signInAsNewUser } from "../../test/support/oauth-login";
import { APP_ORIGIN, createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { updateUserRow } from "../../test/support/user-rows";

/**
 * 外部アプリが利用者の委任で求める、標準と業務のscope。
 */
const DELEGATION_SCOPE = "openid offline_access points:read points:edit";

/**
 * `points:read`で受け付ける、本人の残高一覧の経路。
 */
const BALANCES_PATH = "/api/v1/me/point-balances";

beforeEach(() => {
  // Workerが自分の`/api/auth/jwks`を取りに行く要求を、テスト用の入口へ回す。
  routeAppOriginToWorker();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * 本人の残高一覧を、指定したAuthorizationとDPoPのヘッダーで問い合わせる。
 */
function queryBalances(
  browser: TestBrowser,
  headers: Record<string, string>,
  path = BALANCES_PATH,
): Promise<Response> {
  return browser.fetch(path, {
    method: "QUERY",
    headers: { "content-type": "application/json", ...headers },
    body: "{}",
  });
}

/**
 * DPoP proofを作り、AuthorizationとDPoPのヘッダーにする。
 * 指定しなければ、残高一覧へのQUERYで、Access Tokenの`ath`を付けたproofにする。
 */
async function dpopHeadersOf(
  access: DpopAccess,
  {
    key = access.client.dpopKey,
    method = "QUERY",
    url = `${APP_ORIGIN}${BALANCES_PATH}`,
    athToken = access.tokens.access_token,
  }: { key?: CryptoKeyPair; method?: string; url?: string; athToken?: string } = {},
): Promise<Record<string, string>> {
  return {
    authorization: `DPoP ${access.tokens.access_token}`,
    dpop: await createDpopTestProof(key, { method, url, accessToken: athToken }),
  };
}

/**
 * 応答の状態コードと`code`を読む。
 */
async function problemOf(response: Response): Promise<{ status: number; code: unknown }> {
  const body = await response.json<{ code?: unknown }>();
  return { status: response.status, code: body.code };
}

/**
 * Points独自APIの、DPoPのAccess TokenによるOAuth認証を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#access-tokenとresource-apiの検証
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理操作の認証権限
 */
describe("DPoPのAccess Tokenの検証", () => {
  it("有効なTokenとQUERYのDPoP proofで、本人の取得を受け付ける", async () => {
    const access = await authorizeDpopAccess(DELEGATION_SCOPE);

    const response = await queryBalances(createTestBrowser(), await dpopHeadersOf(access));

    expect(response.status).toBe(200);
  });

  it("CookieのセッションがあってもDPoPのヘッダーがあればOAuthだけで検証し、無効なTokenを拒否する", async () => {
    const access = await authorizeDpopAccess(DELEGATION_SCOPE);

    const response = await queryBalances(access.browser, {
      ...(await dpopHeadersOf(access)),
      authorization: "DPoP invalid-token",
    });

    expect(await problemOf(response)).toEqual({ status: 401, code: "INVALID_ACCESS_TOKEN" });
  });

  it("同じDPoP proofの再送は、401 INVALID_ACCESS_TOKEN と標準のDPoPのチャレンジで拒否する", async () => {
    const access = await authorizeDpopAccess(DELEGATION_SCOPE);
    const headers = await dpopHeadersOf(access);
    const browser = createTestBrowser();

    const first = await queryBalances(browser, headers);
    const replayed = await queryBalances(browser, headers);

    expect(first.status).toBe(200);
    expect(await problemOf(replayed)).toEqual({ status: 401, code: "INVALID_ACCESS_TOKEN" });
    expect(replayed.headers.get("www-authenticate")).toMatch(
      /^DPoP error="invalid_dpop_proof", error_description="[^"]+", algs="EdDSA"$/,
    );
  });

  it.each([
    ["htmが要求のメソッドと違う", { method: "POST" }],
    ["htuが要求のURLと違う", { url: `${APP_ORIGIN}/api/v1/me/notifications` }],
    ["athが別のTokenを指す", { athToken: "another-access-token" }],
  ])("%s DPoP proofは、401 INVALID_ACCESS_TOKEN で拒否する", async (_, proof) => {
    const access = await authorizeDpopAccess(DELEGATION_SCOPE);

    const response = await queryBalances(createTestBrowser(), await dpopHeadersOf(access, proof));

    expect(await problemOf(response)).toEqual({ status: 401, code: "INVALID_ACCESS_TOKEN" });
  });

  it("Tokenに結び付いていない鍵で署名したDPoP proofは、401 INVALID_ACCESS_TOKEN で拒否する", async () => {
    const access = await authorizeDpopAccess(DELEGATION_SCOPE);
    const otherKey = await generateDpopTestKey();

    const response = await queryBalances(
      createTestBrowser(),
      await dpopHeadersOf(access, { key: otherKey }),
    );

    expect(await problemOf(response)).toEqual({ status: 401, code: "INVALID_ACCESS_TOKEN" });
  });

  it("EdDSA以外で署名したDPoP proofは、401 INVALID_ACCESS_TOKEN で拒否する", async () => {
    const access = await authorizeDpopAccess(DELEGATION_SCOPE);

    const response = await queryBalances(createTestBrowser(), {
      authorization: `DPoP ${access.tokens.access_token}`,
      dpop: await createEs256DpopProof(`${APP_ORIGIN}${BALANCES_PATH}`),
    });

    expect(await problemOf(response)).toEqual({ status: 401, code: "INVALID_ACCESS_TOKEN" });
  });

  it.each([
    ["typが`dpop+jwt`でない", { typ: "JWT" }],
    ["critにASCII以外の文字がある", { crit: ["é"] }],
  ])(
    "%s DPoP proofは、誤りの文面によらず401 INVALID_ACCESS_TOKEN と標準のDPoPのチャレンジで拒否する",
    async (_, header) => {
      const access = await authorizeDpopAccess(DELEGATION_SCOPE);
      const headers = await dpopHeadersOf(access);

      const response = await queryBalances(createTestBrowser(), {
        ...headers,
        dpop: withProofHeader(headers.dpop!, header),
      });

      expect(await problemOf(response)).toEqual({ status: 401, code: "INVALID_ACCESS_TOKEN" });
      expect(response.headers.get("www-authenticate")).toMatch(
        /^DPoP error="invalid_dpop_proof", error_description="[^"]+", algs="EdDSA"$/,
      );
    },
  );

  it("DPoP proofのない要求は、401 INVALID_ACCESS_TOKEN で拒否する", async () => {
    const access = await authorizeDpopAccess(DELEGATION_SCOPE);

    const response = await queryBalances(createTestBrowser(), {
      authorization: `DPoP ${access.tokens.access_token}`,
    });

    expect(await problemOf(response)).toEqual({ status: 401, code: "INVALID_ACCESS_TOKEN" });
  });

  it("DPoPのTokenをBearerで送った要求は、本人認証なしとして401で拒否する", async () => {
    const access = await authorizeDpopAccess(DELEGATION_SCOPE);

    const response = await queryBalances(createTestBrowser(), {
      ...(await dpopHeadersOf(access)),
      authorization: `Bearer ${access.tokens.access_token}`,
    });

    expect(await problemOf(response)).toEqual({ status: 401, code: "AUTHENTICATION_REQUIRED" });
  });

  it("Points APIを宛先としないJWT（ID Token）は、401 INVALID_ACCESS_TOKEN と資源メタデータを示すチャレンジで拒否する", async () => {
    const access = await authorizeDpopAccess(DELEGATION_SCOPE);
    const idToken = access.tokens.id_token ?? "";

    const response = await queryBalances(createTestBrowser(), {
      authorization: `DPoP ${idToken}`,
      dpop: await createDpopTestProof(access.client.dpopKey, {
        method: "QUERY",
        url: `${APP_ORIGIN}${BALANCES_PATH}`,
        accessToken: idToken,
      }),
    });

    expect(await problemOf(response)).toEqual({ status: 401, code: "INVALID_ACCESS_TOKEN" });
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer error="invalid_token", error_description="invalid access token", resource_metadata="${APP_ORIGIN}/.well-known/oauth-protected-resource/api/v1"`,
    );
  });

  it.each([
    ["kidのない", {}],
    ["kidが文字列でない", { kid: 123 }],
  ])(
    "公開する署名鍵が2つのとき、%sTokenは401 INVALID_ACCESS_TOKEN と資源メタデータを示すチャレンジで拒否する",
    async (_, header) => {
      await publishDuplicateSigningKey();
      const token = `${encodeJson({ alg: "EdDSA", ...header })}.${encodeJson({})}.c2lnbmF0dXJl`;

      const response = await queryBalances(createTestBrowser(), { authorization: `DPoP ${token}` });

      expect(await problemOf(response)).toEqual({ status: 401, code: "INVALID_ACCESS_TOKEN" });
      expect(response.headers.get("www-authenticate")).toBe(
        `Bearer error="invalid_token", error_description="invalid access token", resource_metadata="${APP_ORIGIN}/.well-known/oauth-protected-resource/api/v1"`,
      );
    },
  );

  it("公開の取得でも、無効なTokenは401 INVALID_ACCESS_TOKEN で拒否する", async () => {
    const access = await authorizeDpopAccess(DELEGATION_SCOPE);
    const path = "/api/v1/search";

    const response = await queryBalances(
      createTestBrowser(),
      await dpopHeadersOf(access, { method: "POST", url: `${APP_ORIGIN}${path}` }),
      path,
    );

    expect(await problemOf(response)).toEqual({ status: 401, code: "INVALID_ACCESS_TOKEN" });
  });

  it("DPoPの要求は要求元の検査をせず、他サイトからのフォーム形式でも本文の形式で判定する", async () => {
    const access = await authorizeDpopAccess(DELEGATION_SCOPE);

    const response = await access.api.fetch("/api/v1/me/transfers", {
      method: "POST",
      headers: { origin: "https://attacker.example", "content-type": "text/plain" },
      body: "{}",
    });

    expect(await problemOf(response)).toEqual({ status: 415, code: "CONTENT_TYPE_UNSUPPORTED" });
  });
});

/**
 * 本人の現在の状態と、本人とクライアントの同意の照合を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#access-tokenとresource-apiの検証
 */
describe("本人の状態と同意", () => {
  it("退会した本人のTokenは、403 ACCOUNT_CLOSED で拒否する", async () => {
    const access = await authorizeDpopAccess(DELEGATION_SCOPE);
    await access.browser.postJson("/api/v1/me/closure", {});

    const response = await queryBalances(access.api, {});

    expect(await problemOf(response)).toEqual({ status: 403, code: "ACCOUNT_CLOSED" });
  });

  it("ログイン停止中の本人のTokenは、401 INVALID_ACCESS_TOKEN で拒否する", async () => {
    const access = await authorizeDpopAccess(DELEGATION_SCOPE);
    await updateUserRow(access.userId, { banned: true });

    const response = await queryBalances(access.api, {});

    expect(await problemOf(response)).toEqual({ status: 401, code: "INVALID_ACCESS_TOKEN" });
  });

  it("同意を取り消したクライアントの発行済みTokenは401 INVALID_ACCESS_TOKEN で拒否し、ほかのクライアントのTokenは受け付ける", async () => {
    const owner = await signInAsNewUser();
    const revoked = await authorizeDpopAccess(DELEGATION_SCOPE, owner);
    const kept = await authorizeDpopAccess(DELEGATION_SCOPE, owner);
    await owner.browser.postJson("/api/auth/oauth2/delete-consent", {
      id: await consentIdOf(owner.browser, revoked.client.clientId),
    });

    const rejected = await queryBalances(revoked.api, {});
    const accepted = await queryBalances(kept.api, {});

    expect(await problemOf(rejected)).toEqual({ status: 401, code: "INVALID_ACCESS_TOKEN" });
    expect(accepted.status).toBe(200);
  });

  it("同意のscopeを縮めると、Tokenに残るscopeでも同意にない操作を403 INSUFFICIENT_SCOPE で拒否する", async () => {
    const access = await authorizeDpopAccess(DELEGATION_SCOPE);
    await access.browser.postJson("/api/auth/oauth2/update-consent", {
      id: await consentIdOf(access.browser, access.client.clientId),
      update: { scopes: ["openid", "offline_access", "points:read"] },
    });

    const read = await queryBalances(access.api, {});
    const edit = await sendJson(access.api, "QUERY", "/api/v1/me/transfers/preview", {});

    expect(read.status).toBe(200);
    expect(await problemOf(edit)).toEqual({ status: 403, code: "INSUFFICIENT_SCOPE" });
  });
});

/**
 * OAuthの要求の回数制限と、OAuthの認証で増えるD1の呼び出しを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#rate-limit
 */
describe("OAuthの要求の回数制限とD1の呼び出し", () => {
  it("同じ本人とクライアントの61回目の要求は429 RATE_LIMITED とし、同じ本人の別のクライアントとCookieは制限しない", async () => {
    const owner = await signInAsNewUser();
    const limited = await authorizeDpopAccess(DELEGATION_SCOPE, owner);
    const other = await authorizeDpopAccess(DELEGATION_SCOPE, owner);
    await waitForFreshRateLimitWindow();

    const statuses: number[] = [];
    for (let index = 0; index < 60; index += 1) {
      statuses.push((await queryBalances(limited.api, {})).status);
    }
    const exceeded = await queryBalances(limited.api, {});
    const otherClient = await queryBalances(other.api, {});
    const cookie = await queryBalances(owner.browser, {});

    expect(new Set(statuses)).toEqual(new Set([200]));
    expect(await problemOf(exceeded)).toEqual({ status: 429, code: "RATE_LIMITED" });
    expect(otherClient.status).toBe(200);
    expect(cookie.status).toBe(200);
  }, 60_000);

  it("OAuthの認証で使うD1の呼び出しは、DPoPの再送の記録と、本人と同意の読み出しの2回だけ", async () => {
    const access = await authorizeDpopAccess(DELEGATION_SCOPE);
    const countD1Calls = watchAllD1Calls();
    // 署名鍵の取得と、認証が使うD1の見張りを済ませる。
    await queryBalances(access.api, {}, "/api/v1/me/unknown");

    const calls = await countD1Calls(() => queryBalances(access.api, {}, "/api/v1/me/unknown"));

    expect(calls).toBe(2);
  });
});

// --------------------------------------------------

/**
 * JSONをbase64urlの文字列にする。
 */
function encodeJson(value: unknown): string {
  return encodeBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}

/**
 * DPoP proofのheaderへ値を足して置き換える。
 * 署名は元のheaderのままなので、署名の検証より前に失敗するproofだけに使う。
 */
function withProofHeader(proof: string, header: Record<string, unknown>): string {
  const [original = "", ...rest] = proof.split(".");
  const decoded = JSON.parse(new TextDecoder().decode(decodeBase64Url(original))) as object;
  return [encodeJson({ ...decoded, ...header }), ...rest].join(".");
}

/**
 * 署名鍵の行を複製して、JWKSに同じ形の鍵を2つ公開する。
 * 署名鍵の更新後に、旧鍵を猶予の間だけ公開している状態にあたる。
 * 複製した行は、テストの終わりに消す。
 */
async function publishDuplicateSigningKey(): Promise<void> {
  // 署名鍵がまだなければ、JWKSの取得で作らせる。
  await createTestBrowser().fetch("/api/auth/jwks");
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO jwks (id, public_key, private_key, created_at, expires_at, alg, crv) SELECT ?, public_key, private_key, created_at, expires_at, alg, crv FROM jwks LIMIT 1",
  )
    .bind(id)
    .run();
  onTestFinished(async () => {
    await env.DB.prepare("DELETE FROM jwks WHERE id = ?").bind(id).run();
  });
}

/**
 * 認証が使い回すD1を含めて、呼び出しを数えるD1を見張り、要求1回のD1の呼び出しの合計を返す関数を作る。
 * 見張り始める前から使われているD1は、一度呼ばれてから数える。
 */
function watchAllD1Calls(): (send: () => Promise<Response>) => Promise<number> {
  const prepare = vi.spyOn(CountingD1Database.prototype, "prepare");
  const batch = vi.spyOn(CountingD1Database.prototype, "batch");
  const databasesOf = () =>
    new Set([...prepare.mock.contexts, ...batch.mock.contexts] as CountingD1Database[]);
  return async (send) => {
    const before = new Map([...databasesOf()].map((database) => [database, database.callCount]));
    await send();
    return [...databasesOf()].reduce(
      (sum, database) => sum + database.callCount - (before.get(database) ?? 0),
      0,
    );
  };
}

/**
 * ES256の鍵で署名したDPoP proofを作る。
 */
async function createEs256DpopProof(url: string): Promise<string> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const signingInput = `${encodeJson({ alg: "ES256", typ: "dpop+jwt", jwk: { kty, crv, x, y } })}.${encodeJson(
    { htm: "QUERY", htu: url, iat: Math.floor(Date.now() / 1000), jti: crypto.randomUUID() },
  )}`;
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    pair.privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${encodeBase64Url(new Uint8Array(signature))}`;
}

/**
 * Rate Limiting bindingのローカルの模擬動作は、60秒の枠を時計の分の区切りで切り替える。
 * 61回の要求が途中で次の枠へまたがらないよう、枠の終わりの15秒間は次の枠まで待つ。
 */
async function waitForFreshRateLimitWindow(): Promise<void> {
  const remainingMs = 60_000 - (Date.now() % 60_000);
  if (remainingMs < 15_000) await scheduler.wait(remainingMs + 100);
}
