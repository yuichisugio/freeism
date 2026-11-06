import { OAUTH_SCOPES, type OAuthScope } from "../../../shared/utils/oauth-scopes";

/**
 * 同意画面に表示する、認可要求の内容。
 * `redirectOrigin`は、承認・拒否の後に戻る先のoriginとする。
 */
export interface OAuthConsentRequest {
  clientId: string;
  redirectOrigin: string;
  scopes: OAuthScope[];
  providesDisplayName: boolean;
}

/**
 * 署名を確かめた認可要求のクエリから、同意画面に表示する内容を読む。
 * クエリは標準の認可処理がクライアント・戻り先・scopeを検証してから署名するため、`client_id`・`redirect_uri`・`scope`を必ず持つ。
 * 表示名は、`profile`を要求したときと、`claims`のUserInfoで`name`・`given_name`・`family_name`のどれかを求めたときに提供する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#同意と連携の開始
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#認可された本人の確認
 * @see ./oauth-consent-request.test.ts
 */
export function parseOAuthConsentRequest(oauthQuery: string): OAuthConsentRequest {
  const query = new URLSearchParams(oauthQuery);
  const scopes = (query.get("scope") ?? "").split(" ").filter(isOAuthScope);
  return {
    clientId: query.get("client_id") ?? "",
    redirectOrigin: new URL(query.get("redirect_uri") ?? "").origin,
    scopes,
    providesDisplayName: scopes.includes("profile") || requestsUserInfoName(query.get("claims")),
  };
}

/**
 * 値が、OAuth Providerが受け付けるscopeかを返す。
 */
function isOAuthScope(value: string): value is OAuthScope {
  return (OAUTH_SCOPES as readonly string[]).includes(value);
}

/**
 * 表示名から作るUserInfoのclaim。
 * 標準のUserInfoは、`given_name`・`family_name`を表示名を空白で分けて返す。
 */
const DISPLAY_NAME_CLAIMS = ["name", "given_name", "family_name"] as const;

/**
 * 認可要求の`claims`が、UserInfoで表示名（またはその一部）を求めるかを返す。
 * 標準の認可処理は、`claims`を検証してJSONの文字列にしてから署名する。
 */
function requestsUserInfoName(claims: string | null): boolean {
  if (claims === null) return false;
  const { userinfo } = JSON.parse(claims) as { userinfo?: Record<string, unknown> };
  return (
    userinfo !== undefined && DISPLAY_NAME_CLAIMS.some((claim) => Object.hasOwn(userinfo, claim))
  );
}
