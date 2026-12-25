/**
 * Accountsの外部アカウントの識別子。
 * 形式は、Accountsの照合入力と共通とする。
 * @see ../../../../../accounts-web-app/docs/specification/v0.1/main.ja.md
 */
export type ExternalAccountIdentifier =
  | { type: "url"; url: string }
  | { type: "provider_account"; provider: string; accountId: string }
  | { type: "provider_username"; provider: string; username: string };

/**
 * 外部アカウントの、証明方法ごとの情報。
 * `verifiedAt`は現在の紐付けの根拠となる成功日時、`checkedAt`・`result`は直近の検証日時・結果とする。
 */
export interface ExternalAccountVerification {
  method: "oauth" | "bidirectional_link" | "dns_txt";
  identifiers: ExternalAccountIdentifier[];
  verifiedAt: string | null;
  checkedAt: string | null;
  result: "verified" | "not_verified" | "indeterminate";
  evidenceUrl: string | null;
}

/**
 * Accountsの一覧取得APIが返す外部アカウントの1件。
 * 連携行には、Accountsの契約の項目だけをこの形で保存する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携情報の更新と公開
 */
export interface ExternalAccount {
  service: string | null;
  displayName: string | null;
  identifiers: ExternalAccountIdentifier[];
  linkedAt: string | null;
  verificationStatus: "verified" | "unverified";
  verifications: ExternalAccountVerification[];
}

/**
 * プロフィールへ返す、外部アカウントの公開の形。
 * 証明方法は、方法と成功日時だけを返す。
 */
export interface ExternalAccountView {
  service: string | null;
  displayName: string | null;
  identifiers: ExternalAccountIdentifier[];
  verificationStatus: "verified" | "unverified";
  verifications: { method: ExternalAccountVerification["method"]; verifiedAt: string | null }[];
  linkedAt: string | null;
}

/**
 * 連携の情報提供状態。
 * 一覧を一度も取得していない連携は、状態を持たない（`null`）。
 */
export type ProvisionStatus = "PROVIDED" | "NOT_PROVIDED";

/**
 * 保存した外部アカウントを、プロフィールへ返す公開の形にする。
 * 直近の検証日時・結果・証拠URLと、証明ごとの識別子は返さない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開プロフィールと本人の設定画面
 * @see ./external-account.test.ts
 */
export function toExternalAccountView(account: ExternalAccount): ExternalAccountView {
  return {
    service: account.service,
    displayName: account.displayName,
    identifiers: account.identifiers,
    verificationStatus: account.verificationStatus,
    verifications: account.verifications.map(({ method, verifiedAt }) => ({ method, verifiedAt })),
    linkedAt: account.linkedAt,
  };
}

/**
 * 保存した外部アカウント一覧から、情報提供状態を求める。
 * 未取得は`null`、空の一覧は`NOT_PROVIDED`、1件以上は`PROVIDED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 */
export function provisionStatusOf(
  externalAccounts: readonly ExternalAccount[] | null,
): ProvisionStatus | null {
  if (externalAccounts === null) return null;
  return externalAccounts.length > 0 ? "PROVIDED" : "NOT_PROVIDED";
}

/**
 * Accountsユーザーの、AccountsのプロフィールURLを返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携情報の更新と公開
 */
export function accountsProfileUrlOf(origin: string, accountsUserId: string): string {
  return `${origin}/profiles/${encodeURIComponent(accountsUserId)}`;
}
