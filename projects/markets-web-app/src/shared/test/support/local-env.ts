import type { AuthEnv } from "../../../backend/infrastructure/auth/auth-options.ts";
import { TEST_SECRETS } from "../../../backend/test/support/test-secrets.ts";

/** Marketsのローカルのorigin。`cloudflare.config.ts`の`development`と同じ値とする。 */
export const APP_ORIGIN = "http://localhost:3001";

/** 偽の接続先のorigin。PointsとAccountsは、`cloudflare.config.ts`の`development`と同じ値とする。 */
export const POINTS_ORIGIN = "http://localhost:3000";
export const ACCOUNTS_ORIGIN = "http://localhost:3002";
/** 偽のGoogleとGitHubをまとめて置くorigin。 */
export const LOGIN_ORIGIN = "http://localhost:3003";

/** D1へ見本データを入れるときに、Better Authの標準の暗号化とCookieの署名に使う設定。 */
export const LOCAL_AUTH_ENV: AuthEnv & Pick<typeof TEST_SECRETS, "CLAIM_TOKEN_HMAC_KEY"> = {
  ...TEST_SECRETS,
  APP_ENV: "development",
  APP_ORIGIN,
  OAUTH_PROXY_PRODUCTION_URL: APP_ORIGIN,
  POINTS_PROVIDERS: [
    {
      id: "local",
      displayName: "Points (local)",
      origin: POINTS_ORIGIN,
      resource: `${POINTS_ORIGIN}/api/v1`,
      clientId: "UNSET",
      acceptsNewAuctions: true,
    },
  ],
  ACCOUNTS_ORIGIN,
  ACCOUNTS_CLIENT_ID: "UNSET",
};
