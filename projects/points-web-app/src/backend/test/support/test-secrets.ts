/**
 * Workersのテストと結合テストで使うsecrets。
 * 外部のGoogle・GitHubへの通信はテスト用の応答へ置き換えるため、実際の資格情報は使わない。
 * `vp build`は`.env.local`を`dist/server/.dev.vars`へ写すため、結合テストでもこの値を明示して上書きする。
 * @see ../../../../vite.config.ts
 */
export const TEST_SECRETS = {
  BETTER_AUTH_SECRETS: "1:worker-test-secret-value-at-least-32-characters",
  GOOGLE_CLIENT_ID: "worker-test-google-client-id",
  GOOGLE_CLIENT_SECRET: "worker-test-google-client-secret",
  GITHUB_CLIENT_ID: "worker-test-github-client-id",
  GITHUB_CLIENT_SECRET: "worker-test-github-client-secret",
  ACCOUNTS_KEY_ENCRYPTION_KEY: "d29ya2VyLXRlc3Qta2V5LWVuY3J5cHRpb24ta2V5LTE=",
};
