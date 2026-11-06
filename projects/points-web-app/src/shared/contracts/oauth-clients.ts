import type { OAUTH_CLIENT_STATUSES } from "../schemas/oauth-client";

/**
 * OAuthクライアントの管理者の1人。
 * 管理者と`appAdmin`へ返すため、非公開の人物も名前とユーザーIDを示す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#oauthクライアント管理のapi
 */
export interface OAuthClientAdmin {
  userId: string;
  name: string;
  addedAt: string;
}

/**
 * 一覧・登録・更新で共通の、OAuthクライアントの表示。
 * `jwks`は公開鍵だけを持つ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#oauthクライアント管理のapi
 */
export interface OAuthClient {
  clientId: string;
  name: string;
  uri: string | null;
  description: string | null;
  redirectUris: string[];
  jwks: { keys: Record<string, unknown>[] };
  status: (typeof OAUTH_CLIENT_STATUSES)[number];
  createdAt: string;
  updatedAt: string;
  admins: OAuthClientAdmin[];
}
