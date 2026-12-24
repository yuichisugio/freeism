import { generateCodeChallenge, verifyDpopProof } from "better-auth/oauth2";
import { env } from "cloudflare:workers";
import {
  calculateJwkThumbprint,
  exportJWK,
  generateKeyPair,
  importJWK,
  type JWK_OKP_Private,
  jwtVerify,
  SignJWT,
} from "jose";
import { http, HttpResponse, type RequestHandler } from "msw";
import { nanoid } from "nanoid";
import * as v from "valibot";

/** 接続先に登録した、Marketsのクライアントの鍵。 */
interface ClientKeys {
  clientPrivateKeyJwk: JWK_OKP_Private;
  dpopPrivateKeyJwk: JWK_OKP_Private;
}

/** 本人が認可した内容。 */
interface Approval {
  sub: string;
  scope: string;
  nonce: string | null;
  codeChallenge: string | null;
}

/** 接続先が発行したトークンの組。 */
interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
}

type ReceivedRequest = Pick<Request, "url" | "method" | "headers" | "text">;

interface ServerRegistration {
  origin: string;
  clientId: string;
  keys: ClientKeys;
}

const signingKeys = await generateKeyPair("EdDSA", { crv: "Ed25519" });

/**
 * PointsかAccountsの、OAuthの認可サーバーと資源サーバーの代わり。
 * `network.use(...server.handlers)`で通信を置き換える。
 * client assertionとDPoP proofを実際に検証し、受け付けられない要求は、接続先と同じ失敗で返す。
 */
export class FakeOAuthServer {
  readonly origin: string;
  readonly handlers: RequestHandler[];
  /** 検証を通ったトークンの要求。 */
  readonly tokenRequests: URLSearchParams[] = [];
  /** 発行したトークン。新しいものを後ろに並べる。 */
  readonly issued: IssuedTokens[] = [];
  /** トークンの要求への応答を差し替える。`undefined`を返すと、通常どおり発行する。 */
  interceptTokenRequest: (
    parameters: URLSearchParams,
  ) => Response | undefined | Promise<Response | undefined> = () => undefined;

  readonly #clientId: string;
  readonly #keys: ClientKeys;
  readonly #usedProofIds = new Set<string>();
  /** 発行したトークンの、認可した本人の`sub`。 */
  readonly #subjects = new Map<string, string | undefined>();
  #approval: Approval | undefined;

  constructor({ origin, clientId, keys }: ServerRegistration) {
    this.origin = origin;
    this.#clientId = clientId;
    this.#keys = keys;
    this.handlers = [
      http.get(`${origin}/.well-known/openid-configuration`, () =>
        HttpResponse.json(this.metadata),
      ),
      http.get(this.metadata.jwks_uri, async () =>
        HttpResponse.json({ keys: [await exportJWK(signingKeys.publicKey)] }),
      ),
      http.post(this.metadata.token_endpoint, ({ request }) => this.#handleTokenRequest(request)),
    ];
  }

  get metadata() {
    return {
      issuer: this.origin,
      authorization_endpoint: `${this.origin}/api/auth/oauth2/authorize`,
      token_endpoint: `${this.origin}/api/auth/oauth2/token`,
      jwks_uri: `${this.origin}/api/auth/jwks`,
      id_token_signing_alg_values_supported: ["EdDSA"],
    };
  }

  /** 認証元の画面で、本人として同意する。`scope`を省くと、要求されたscopeをすべて許可する。 */
  approve(authorizationUrl: URL, { sub, scope }: { sub: string; scope?: string }): void {
    const query = authorizationUrl.searchParams;
    this.#approval = {
      sub,
      scope: scope ?? query.get("scope")!,
      nonce: query.get("nonce"),
      codeChallenge: query.get("code_challenge"),
    };
  }

  /**
   * 資源APIの応答を置き換える。
   * DPoP proofを検証できない要求には、`respond`を呼ばずに`401 INVALID_ACCESS_TOKEN`を返す。
   */
  resource(
    method: "QUERY" | "POST",
    path: string,
    respond: (request: { accessToken: string; body: unknown }) => Response | Promise<Response>,
  ): RequestHandler {
    return http.all(`${this.origin}${path}`, async ({ request }) => {
      const accessToken = request.headers.get("Authorization")?.replace(/^DPoP /, "");
      if (
        request.method !== method ||
        !accessToken ||
        !(await this.isValidProof(request, accessToken))
      ) {
        return problem(401, "INVALID_ACCESS_TOKEN");
      }
      return respond({ accessToken, body: await request.json() });
    });
  }

  /** 本人のトークンの組を発行する。Refresh Tokenで更新したトークンも、同じ本人のものになる。 */
  issueTokens(sub: string | undefined): IssuedTokens {
    const tokens = { accessToken: `access-${nanoid()}`, refreshToken: `refresh-${nanoid()}` };
    this.issued.push(tokens);
    this.#subjects.set(tokens.accessToken, sub).set(tokens.refreshToken, sub);
    return tokens;
  }

  /** トークンを認可した本人の`sub`を返す。 */
  protected findSubject(token: string): string | undefined {
    return this.#subjects.get(token);
  }

  /** ID Tokenを発行する。 */
  async signIdToken(claims: { sub: string; nonce?: string | null }): Promise<string> {
    return new SignJWT({ ...claims, email: "real@example.com", email_verified: true })
      .setProtectedHeader({ alg: "EdDSA" })
      .setIssuer(this.origin)
      .setAudience(this.#clientId)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(signingKeys.privateKey);
  }

  async #handleTokenRequest(request: ReceivedRequest): Promise<Response> {
    const parameters = new URLSearchParams(await request.text());
    if (!(await this.#isValidClient(parameters)) || !(await this.isValidProof(request))) {
      return HttpResponse.json({ error: "invalid_client" }, { status: 401 });
    }
    this.tokenRequests.push(parameters);
    return (await this.interceptTokenRequest(parameters)) ?? this.#respondWithTokens(parameters);
  }

  async #respondWithTokens(parameters: URLSearchParams): Promise<Response> {
    const response = { token_type: "DPoP", expires_in: 900, scope: parameters.get("scope") };
    let sub = this.findSubject(parameters.get("refresh_token") ?? "");
    if (parameters.get("grant_type") === "authorization_code") {
      const { codeChallenge, scope, ...claims } = this.#approval!;
      if ((await generateCodeChallenge(parameters.get("code_verifier")!)) !== codeChallenge) {
        return HttpResponse.json({ error: "invalid_grant" }, { status: 400 });
      }
      Object.assign(response, { scope, id_token: await this.signIdToken(claims) });
      ({ sub } = claims);
    }
    const { accessToken, refreshToken } = this.issueTokens(sub);
    return HttpResponse.json({
      ...response,
      access_token: accessToken,
      refresh_token: refreshToken,
    });
  }

  async #isValidClient(parameters: URLSearchParams): Promise<boolean> {
    try {
      const { protectedHeader } = await jwtVerify(
        parameters.get("client_assertion")!,
        await importJWK(toPublicJwk(this.#keys.clientPrivateKeyJwk), "EdDSA"),
        {
          issuer: this.#clientId,
          subject: this.#clientId,
          audience: this.metadata.token_endpoint,
          algorithms: ["EdDSA"],
          requiredClaims: ["jti", "exp"],
          maxTokenAge: "60s",
        },
      );
      return protectedHeader.kid === this.#keys.clientPrivateKeyJwk.kid;
    } catch {
      return false;
    }
  }

  /** DPoP proofを検証し、使用済みとして記録する。 */
  protected async isValidProof(
    { method, url, headers }: Pick<ReceivedRequest, "method" | "url" | "headers">,
    accessToken?: string,
    proof = headers.get("DPoP"),
  ): Promise<boolean> {
    try {
      const { jti } = await verifyDpopProof({
        proofJwt: proof!,
        method,
        url,
        accessToken,
        expectedJkt: await calculateJwkThumbprint(toPublicJwk(this.#keys.dpopPrivateKeyJwk)),
        signingAlgorithms: ["EdDSA"],
      });
      const isNew = !this.#usedProofIds.has(jti);
      this.#usedProofIds.add(jti);
      return isNew;
    } catch {
      return false;
    }
  }
}

/** 確定した一括精算。 */
interface CommittedDebit {
  idempotencyKey: string;
  debitedAt: string;
  winners: {
    sub: string;
    components: { evaluationCriterionId: string; requiredAmount: string }[];
  }[];
}

type RejectionReason = "AUTHORIZATION_UNAVAILABLE" | "INSUFFICIENT_BALANCE";

/**
 * Pointsの代わり。
 * 一括精算を、接続先と同じ順の検査・冪等キーの照合・全件の一括確定で処理する。
 */
export class FakePointsServer extends FakeOAuthServer {
  /** 確定した一括精算。同じキーの再送では増えない。 */
  readonly debits: CommittedDebit[] = [];
  /** 引き落としを拒否する、Points本人の`sub`と理由。 */
  readonly rejectedSubjects = new Map<string, RejectionReason>();
  /** 拒否するAccess Token。更新すれば受け付ける。 */
  readonly rejectedAccessTokens = new Set<string>();
  /** 停止中か、存在しない評価軸。 */
  readonly unavailableCriteria = new Map<string, "INACTIVE" | "NOT_FOUND">();
  /**
   * 一括精算の応答を差し替える。
   * `process`を呼ぶと、通常どおり処理した応答を返す。
   * `process`を呼んでから`HttpResponse.error()`を返すと、確定した後に応答が失われた状態になる。
   */
  interceptDebit: (process: () => Promise<Response>) => Response | Promise<Response> = (process) =>
    process();

  constructor(registration: ServerRegistration) {
    super(registration);
    this.handlers.push(
      http.post(`${this.origin}/api/v1/settlement-debits`, ({ request }) =>
        this.interceptDebit(() => this.#debit(request)),
      ),
    );
  }

  async #debit(request: ReceivedRequest): Promise<Response> {
    const text = await request.text();
    if (new TextEncoder().encode(text).length > DEBIT_BODY_MAX_BYTES) {
      return problem(413, "REQUEST_BODY_TOO_LARGE");
    }
    const body = v.safeParse(debitBodySchema, JSON.parse(text));
    if (!body.success) return problem(422, "VALIDATION_FAILED");
    const idempotencyKey = request.headers.get("Idempotency-Key");
    if (!idempotencyKey) return problem(400, "IDEMPOTENCY_KEY_REQUIRED");

    const winners: CommittedDebit["winners"] = [];
    const invalidIndexes: number[] = [];
    for (const [index, { accessToken, dpopProof, components }] of body.output.winners.entries()) {
      const sub = this.findSubject(accessToken);
      if (
        sub === undefined ||
        this.rejectedAccessTokens.has(accessToken) ||
        !(await this.isValidProof(request, accessToken, dpopProof))
      ) {
        invalidIndexes.push(index);
      } else {
        winners.push({ sub, components });
      }
    }
    if (invalidIndexes.length > 0) {
      return rejection(
        invalidIndexes.map((index) => ({ index, reason: "AUTHORIZATION_UNAVAILABLE" })),
      );
    }

    const committed = this.debits.find((debit) => debit.idempotencyKey === idempotencyKey);
    if (committed) {
      return JSON.stringify(committed.winners) === JSON.stringify(winners)
        ? debited(committed)
        : problem(409, "IDEMPOTENCY_KEY_REUSED");
    }
    const criteria = winners.flatMap(({ components }) =>
      components.map(({ evaluationCriterionId }) =>
        this.unavailableCriteria.get(evaluationCriterionId),
      ),
    );
    if (criteria.includes("NOT_FOUND")) return problem(404, "RESOURCE_NOT_FOUND");
    if (criteria.includes("INACTIVE")) return problem(409, "EVALUATION_CRITERION_INACTIVE");
    const rejectedWinners = winners.flatMap(({ sub }, index) => {
      const reason = this.rejectedSubjects.get(sub);
      return reason ? [{ index, reason }] : [];
    });
    if (rejectedWinners.length > 0) return rejection(rejectedWinners);

    const debit = { idempotencyKey, debitedAt: new Date().toISOString(), winners };
    this.debits.push(debit);
    return debited(debit);
  }
}

/** 一括精算の本文の上限。 */
const DEBIT_BODY_MAX_BYTES = 1_048_576;

const debitBodySchema = v.strictObject({
  winners: v.pipe(
    v.array(
      v.strictObject({
        accessToken: v.string(),
        dpopProof: v.string(),
        components: v.pipe(
          v.array(
            v.strictObject({
              evaluationCriterionId: v.string(),
              requiredAmount: v.pipe(v.string(), v.regex(/^\d+(?:\.\d{1,4})?$/)),
            }),
          ),
          v.minLength(1),
        ),
      }),
    ),
    v.minLength(1),
  ),
});

function debited({ debitedAt }: CommittedDebit): Response {
  return HttpResponse.json({
    data: { status: "DEBITED", debitedAt },
    meta: { requestId: `req_${nanoid()}` },
  });
}

/** 落札者ごとの拒否を返す。認可の拒否があれば、全体のコードも認可の拒否とする。 */
function rejection(rejectedWinners: { index: number; reason: RejectionReason }[]): Response {
  const code = rejectedWinners.some(({ reason }) => reason === "AUTHORIZATION_UNAVAILABLE")
    ? "AUTHORIZATION_UNAVAILABLE"
    : "INSUFFICIENT_BALANCE";
  return problem(409, code, {}, { rejectedWinners });
}

/** 設定にあるPointsの接続先`local`の代わりを作る。 */
export function createPointsServer(): FakePointsServer {
  const [{ origin, clientId }] = env.POINTS_PROVIDERS as [Env["POINTS_PROVIDERS"][number]];
  return new FakePointsServer({
    origin,
    clientId,
    keys: JSON.parse(env.POINTS_PROVIDER_KEYS).local,
  });
}

/** 設定にあるAccountsの代わりを作る。 */
export function createAccountsServer(): FakeOAuthServer {
  return new FakeOAuthServer({
    origin: env.ACCOUNTS_ORIGIN,
    clientId: env.ACCOUNTS_CLIENT_ID,
    keys: JSON.parse(env.ACCOUNTS_PROVIDER_KEYS),
  });
}

/** 接続先のAPIが返す、Problem Detailsの失敗を作る。 */
export function problem(
  status: number,
  code: string,
  headers?: Record<string, string>,
  extension?: object,
): Response {
  return HttpResponse.json(
    { type: "about:blank", title: code, status, code, requestId: "req_points", ...extension },
    { status, headers: { ...headers, "Content-Type": "application/problem+json" } },
  );
}

function toPublicJwk({ kty, crv, x }: JWK_OKP_Private) {
  return { kty, crv, x };
}
