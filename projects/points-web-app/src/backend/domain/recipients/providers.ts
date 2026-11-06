import type { ProviderId } from "../../../shared/contracts/recipient";

/**
 * Providerごとに、サービス内のユーザー名を小文字化するか。
 * Accountsの`providerRules`と同じ値にする。
 * @see ../../../../../accounts-web-app/src/backend/domain/identity/providers.ts
 */
const LOWERCASES_USERNAME: Record<ProviderId, boolean> = {
  google: false,
  github: true,
  orcid: false,
  gitlab: true,
  stackoverflow: false,
  qiita: true,
  note: true,
  zenn: true,
  codeberg: true,
  x: true,
  huggingface: true,
};

/**
 * 値がProvider表のProvider識別子かを判定する。
 * @see ./providers.test.ts
 */
export function isProviderId(value: string): value is ProviderId {
  return Object.hasOwn(LOWERCASES_USERNAME, value);
}

/**
 * Provider表の小文字化の規則で、サービス内のユーザー名を正規化する。
 * @see ./providers.test.ts
 */
export function normalizeProviderUsername(provider: ProviderId, username: string): string {
  return LOWERCASES_USERNAME[provider] ? username.toLowerCase() : username;
}
