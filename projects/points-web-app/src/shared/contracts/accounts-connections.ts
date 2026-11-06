/**
 * 利用者が連携先として選ぶ、接続先Accountsの表示。
 * 全体管理者には、Client IDと登録用の情報を加えて返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1accounts-connections
 */
export interface AccountsConnection {
  id: string;
  origin: string;
  displayName: string;
  status: "PENDING_CLIENT_REGISTRATION" | "ACTIVE" | "WITHDRAWN";
  version: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * 全体管理者に返す接続先。
 * Client IDと、Accountsへ登録する情報を加える。
 * Client IDは登録待ちでは`null`、登録用の情報は取り下げた接続先では`null`とする。
 * `jwks`は、署名用の公開JWKだけを持つ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1accounts-connections
 */
export interface AdminAccountsConnection extends AccountsConnection {
  clientId: string | null;
  registration: {
    applicationName: string;
    applicationUrl: string;
    redirectUri: string;
    jwks: {
      keys: { kty: "OKP"; crv: "Ed25519"; x: string; kid: string; alg: "EdDSA"; use: "sig" }[];
    };
  } | null;
}
