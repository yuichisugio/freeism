/**
 * Accountsの照合API（`QUERY /api/v1/identities/resolve`）の1要求に入れる識別子の上限。
 * @see ../../../../../accounts-web-app/docs/specification/v0.1/main.ja.md
 */
export const ACCOUNTS_RESOLVE_IDENTIFIER_LIMIT = 1_000;

/**
 * Accountsの照合APIへ送る識別子。
 * 値は、Pointsで正規化せずに入力した値を入れる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 */
export type AccountsIdentifier =
  | { type: "url"; url: string }
  | { type: "accounts_user"; accountsUserId: string }
  | { type: "provider_account"; provider: string; accountId: string }
  | { type: "provider_username"; provider: string; username: string };

/**
 * 識別子1件の照合結果。
 * `MATCHED`は人物を特定できた回答、`NO_MATCH`は見つからない回答、`INVALID_INPUT`は受付できない入力への回答とする。
 */
export type AccountsResolution =
  | { status: "MATCHED"; accountsUserId: string }
  | { status: "NO_MATCH" }
  | { status: "INVALID_INPUT" };

/**
 * 1つの接続先へ、識別子を照合する。
 * 1回に渡す識別子は`ACCOUNTS_RESOLVE_IDENTIFIER_LIMIT`件以下とし、結果は入力の順に返す。
 */
export interface AccountsIdentityResolver {
  resolve(identifiers: readonly AccountsIdentifier[]): Promise<readonly AccountsResolution[]>;
}
