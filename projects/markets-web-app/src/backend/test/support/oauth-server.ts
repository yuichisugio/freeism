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
  #approval: Approval | undefined;

  constructor({ origin, clientId, keys }: { origin: string; clientId: string; keys: ClientKeys }) {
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
        !(await this.#isValidProof(request, accessToken))
      ) {
        return problem(401, "INVALID_ACCESS_TOKEN");
      }
      return respond({ accessToken, body: await request.json() });
    });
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
    if (!(await this.#isValidClient(parameters)) || !(await this.#isValidProof(request))) {
      return HttpResponse.json({ error: "invalid_client" }, { status: 401 });
    }
    this.tokenRequests.push(parameters);
    return (await this.interceptTokenRequest(parameters)) ?? this.#issueTokens(parameters);
  }

  async #issueTokens(parameters: URLSearchParams): Promise<Response> {
    const tokens = { accessToken: `access-${nanoid()}`, refreshToken: `refresh-${nanoid()}` };
    const response = {
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      token_type: "DPoP",
      expires_in: 900,
      scope: parameters.get("scope"),
    };
    if (parameters.get("grant_type") === "authorization_code") {
      const { codeChallenge, scope, ...claims } = this.#approval!;
      if ((await generateCodeChallenge(parameters.get("code_verifier")!)) !== codeChallenge) {
        return HttpResponse.json({ error: "invalid_grant" }, { status: 400 });
      }
      Object.assign(response, { scope, id_token: await this.signIdToken(claims) });
    }
    this.issued.push(tokens);
    return HttpResponse.json(response);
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

  async #isValidProof(request: ReceivedRequest, accessToken?: string): Promise<boolean> {
    try {
      const { jti } = await verifyDpopProof({
        proofJwt: request.headers.get("DPoP")!,
        method: request.method,
        url: request.url,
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

/** 設定にあるPointsの接続先`local`の代わりを作る。 */
export function createPointsServer(): FakeOAuthServer {
  const [{ origin, clientId }] = env.POINTS_PROVIDERS as [Env["POINTS_PROVIDERS"][number]];
  return new FakeOAuthServer({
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
export function problem(status: number, code: string, headers?: Record<string, string>): Response {
  return HttpResponse.json(
    { type: "about:blank", title: code, status, code, requestId: "req_points" },
    { status, headers: { ...headers, "Content-Type": "application/problem+json" } },
  );
}

function toPublicJwk({ kty, crv, x }: JWK_OKP_Private) {
  return { kty, crv, x };
}
