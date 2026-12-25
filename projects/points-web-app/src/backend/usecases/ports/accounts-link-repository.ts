import type { ExternalAccount } from "../../domain/accounts-links/external-account";

/**
 * 本人とAccountsユーザーの連携（`accounts-*`の標準Accountの行）。
 * `id`は連携ID（`account.id`）、`accountsUserId`は検証済みの`sub`とする。
 */
export interface AccountsLink {
  id: string;
  userId: string;
  connectionId: string;
  accountsUserId: string;
}

/**
 * 連携行へ保存する、取得した外部アカウント一覧。
 * `fetchedAt`は取得に成功した日時（Unixミリ秒）とする。
 */
export interface ExternalAccountsSnapshot {
  linkId: string;
  userId: string;
  externalAccounts: readonly ExternalAccount[];
  fetchedAt: number;
}

/**
 * Accounts連携の保存先。
 * 連携の作成・更新・解除はBetter Authの標準の処理が行い、ここでは本人の連携の読み出しと一覧の保存だけを扱う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携情報の更新と公開
 */
export interface AccountsLinkRepository {
  /**
   * 本人のAccounts連携を返す。
   * 他人の連携と、Accounts以外の標準Accountの行は`null`とする。
   */
  findOwned(userId: string, linkId: string): Promise<AccountsLink | null>;

  /**
   * 本人のAccounts連携の行へ、外部アカウント一覧と取得日時を保存する。
   * 対象の行がなければ何も変えず、`false`を返す。
   */
  saveExternalAccounts(snapshot: ExternalAccountsSnapshot): Promise<boolean>;
}
