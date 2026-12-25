/** Accountsで所有を確認した外部アカウント。 */
export interface VerifiedAccount {
  /** サービスの識別子。不明なら`null`とする。 */
  service: string | null;
  /** `service`でのユーザー名。なければ`null`とする。 */
  accountName: string | null;
  url: string | null;
  /** 所有の証明のうち、最も古い日時。UTCのRFC 3339形式とする。 */
  verifiedAt: string;
}

/** Accountsから取得した結果。 */
export type AccountsResult =
  | {
      outcome: "SUCCEEDED";
      /** 本人が提供を許可した外部アカウント。提供中のものがなければ空とする。 */
      verifiedAccounts: VerifiedAccount[];
    }
  | {
      outcome: "UNAVAILABLE";
      /** Accountsが`Retry-After`で示した、秒数か日時。 */
      retryAfter?: string;
      /** 運用のログに残す例外。 */
      cause?: unknown;
    };

/** AccountsのAPIへの要求。 */
export interface AccountsGateway {
  /** Accountsユーザーが提供を許可した外部アカウントを、全件取得する。 */
  listVerifiedAccounts(accountsUserId: string): Promise<AccountsResult>;
}
