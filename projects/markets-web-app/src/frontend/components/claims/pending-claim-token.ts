/**
 * ログインの間だけ預ける、検証する落札証明のトークン。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#トークンによる検証
 */
const STORAGE_KEY = "markets-claim-token";

export function savePendingClaimToken(token: string) {
  try {
    sessionStorage.setItem(STORAGE_KEY, token);
  } catch {
    // 保存できないブラウザでは、ログインの後に証明コードを入力する。
  }
}

export function readPendingClaimToken(): string | undefined {
  try {
    return sessionStorage.getItem(STORAGE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function clearPendingClaimToken() {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // 保存できないブラウザには、消すトークンもない。
  }
}
