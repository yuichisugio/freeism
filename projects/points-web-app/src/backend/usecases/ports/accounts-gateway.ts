import type { ExternalAccount } from "../../domain/accounts-links/external-account";
import type { AccountsIdentityResolver } from "../../domain/recipients/accounts-identity";

/**
 * Accountsへ登録する、Ed25519の公開JWK。
 * `kid`はJWK Thumbprint（RFC 7638）とし、署名用の鍵ではJWTのheaderにも同じ値を使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 */
export interface AccountsPublicJwk {
  kty: "OKP";
  crv: "Ed25519";
  x: string;
  kid: string;
  alg: "EdDSA";
  use: "sig";
}

/**
 * 接続先ごとに作る、署名用とDPoP用の鍵。
 * 秘密鍵は、接続先IDと用途をAADに入れたAES-256-GCMの暗号文とする。
 */
export interface AccountsConnectionKeys {
  signingPublicJwk: AccountsPublicJwk;
  signingPrivateKeyCiphertext: string;
  dpopPublicJwk: AccountsPublicJwk;
  dpopPrivateKeyCiphertext: string;
}

/**
 * Accountsへ要求するために使う、接続先と鍵。
 * `origin`はURL Standardで直列化した値とする。
 */
export interface AccountsConnectionSecret extends AccountsConnectionKeys {
  id: string;
  origin: string;
  clientId: string;
}

/**
 * Accountsとのやり取りを完了できなかった理由。
 * - `UNAVAILABLE`：通信失敗・429・5xx・要求全体の拒否（400・413・415）など、一時的に使えない。
 * - `TIMEOUT`：1回の要求が10秒以内に終わらなかった。
 * - `INVALID_RESPONSE`：応答のJSON・形・origin・件数・位置が契約と合わない。
 * - `CLIENT_UNAUTHORIZED`：照合・一覧取得で、Accountsがクライアントの認証を拒否した（トークンの401・`invalid_client`など、資源APIの401・403）。
 * - `CLIENT_REJECTED`：Client Credentialsの確認で、Accountsがクライアントの認証を拒否した。
 * - `DISCOVERY_INVALID`：メタデータがないか、Pointsが使う機能に対応していない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 */
export type AccountsDependencyFailure =
  | "UNAVAILABLE"
  | "TIMEOUT"
  | "INVALID_RESPONSE"
  | "CLIENT_UNAUTHORIZED"
  | "CLIENT_REJECTED"
  | "DISCOVERY_INVALID";

/**
 * Accountsとのやり取りを完了できなかったことを表す例外。
 * `retryAfter`は、Accountsが429で返した`Retry-After`の値とする。
 */
export class AccountsDependencyError extends Error {
  constructor(
    readonly reason: AccountsDependencyFailure,
    readonly retryAfter: string | null = null,
    options?: ErrorOptions,
  ) {
    super(reason, options);
    this.name = "AccountsDependencyError";
  }
}

/**
 * 1つの要求の中で、1つの接続先へ照合と外部アカウント一覧の取得を行う。
 * Access TokenとDPoPのnonceは、照合と一覧の取得で使い回す。
 * トークンの取得の途中でメタデータを読めなければ、`INVALID_RESPONSE`で失敗する。
 */
export interface AccountsSession extends AccountsIdentityResolver {
  /**
   * Accountsユーザーの、Pointsへ提供中の外部アカウント一覧を、Accountsの契約の項目だけにして返す。
   * 対象のユーザーがいないか提供中でなければ、空の一覧を返す。
   * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携情報の更新と公開
   */
  listExternalAccounts(accountsUserId: string): Promise<ExternalAccount[]>;
}

/**
 * 接続先Accountsとのやり取り。
 * 失敗は`AccountsDependencyError`として投げ、照合で人物が見つからない`NO_MATCH`とは区別する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 */
export interface AccountsGateway {
  /**
   * 接続先のメタデータを取得し、Pointsが使う認証方式とAPIの機能に対応していることを確かめる。
   */
  verifyDiscovery(origin: string): Promise<void>;

  /**
   * 接続先の署名用とDPoP用のEd25519鍵を作り、秘密鍵を暗号化して返す。
   */
  createConnectionKeys(connectionId: string): Promise<AccountsConnectionKeys>;

  /**
   * Client IDと保存済みの鍵で、Client Credentialsの`identities:read` Access Tokenを取得できることを確かめる。
   */
  verifyClient(connection: AccountsConnectionSecret): Promise<void>;

  /**
   * 1つの要求の中で、その接続先とやり取りする`AccountsSession`を作る。
   */
  openSession(connection: AccountsConnectionSecret): AccountsSession;
}
