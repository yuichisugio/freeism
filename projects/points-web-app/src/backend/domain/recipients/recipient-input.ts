import { serializeOrigin } from "../accounts-connections/accounts-origin";
import { compareTexts, type Recipient } from "../distribution/recipient-key";
import type { NewLedgerEntry } from "../points/point-ledger-entry";
import type { AccountsIdentifier } from "./accounts-identity";
import { normalizeProfileUrl } from "./profile-url";
import { normalizeProviderUsername, type ProviderId } from "./providers";

/**
 * 1つの宛先に指定できるURL候補の件数の上限。
 */
export const RECIPIENT_PROFILE_URL_LIMIT = 5;

/**
 * URL候補1件の文字数の上限。
 */
export const RECIPIENT_PROFILE_URL_MAX_LENGTH = 512;

/**
 * AccountsユーザーID・Providerの固有ID・ユーザー名のUTF-8での長さの上限（bytes）。
 */
export const RECIPIENT_IDENTIFIER_MAX_BYTES = 256;

/**
 * 評価の宛先として入力した値。
 * 入力形式の検証を通った値とし、URL候補・ユーザー名・originは入力のまま持つ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#宛先の指定
 */
export type RecipientInput =
  | { type: "URL"; profileUrls: readonly string[] }
  | { type: "ACCOUNTS_USER"; accountsOrigin: string; accountsUserId: string }
  | { type: "PROVIDER_ACCOUNT"; provider: ProviderId; providerAccountId: string }
  | { type: "PROVIDER_USERNAME"; provider: ProviderId; providerUsername: string };

/**
 * 本人が決まっていない受取先。
 */
export type UnclaimedRecipient = Exclude<Recipient, { type: "USER" }>;

/**
 * ポイント増減履歴の、入力した宛先の列。
 */
export type RecipientInputColumns = Pick<
  NewLedgerEntry,
  | "recipientType"
  | "recipientProfileUrls"
  | "recipientAccountsOrigin"
  | "recipientAccountsUserId"
  | "recipientProvider"
  | "recipientProviderAccountId"
  | "recipientProviderUsername"
>;

/**
 * 入力した宛先を、受取先キーを作るための正規化した受取先にする。
 * URL候補はAccountsと同じ規則で正規化して重複を除いて昇順に並べ、ユーザー名はProvider表の規則で正規化し、originはURL Standardで直列化する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#合算単位と端数
 * @see ./recipient-input.test.ts
 */
export function recipientOf(input: RecipientInput): UnclaimedRecipient {
  switch (input.type) {
    case "URL":
      return {
        type: input.type,
        profileUrls: [...new Set(input.profileUrls.map(requireNormalizedProfileUrl))].toSorted(
          compareTexts,
        ),
      };
    case "ACCOUNTS_USER":
      return {
        type: input.type,
        accountsOrigin: serializeOrigin(input.accountsOrigin),
        accountsUserId: input.accountsUserId,
      };
    case "PROVIDER_ACCOUNT":
      return input;
    case "PROVIDER_USERNAME":
      return {
        type: input.type,
        provider: input.provider,
        providerUsername: normalizeProviderUsername(input.provider, input.providerUsername),
      };
  }
}

/**
 * 入力した宛先を、ポイント増減履歴へ保存する列にする。
 * URL候補とユーザー名は入力のまま保存し、originはURL Standardで直列化して保存する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ./recipient-input.test.ts
 */
export function recipientInputColumns(input: RecipientInput): RecipientInputColumns {
  switch (input.type) {
    case "URL":
      return { recipientType: input.type, recipientProfileUrls: [...input.profileUrls] };
    case "ACCOUNTS_USER":
      return {
        recipientType: input.type,
        recipientAccountsOrigin: serializeOrigin(input.accountsOrigin),
        recipientAccountsUserId: input.accountsUserId,
      };
    case "PROVIDER_ACCOUNT":
      return {
        recipientType: input.type,
        recipientProvider: input.provider,
        recipientProviderAccountId: input.providerAccountId,
      };
    case "PROVIDER_USERNAME":
      return {
        recipientType: input.type,
        recipientProvider: input.provider,
        recipientProviderUsername: input.providerUsername,
      };
  }
}

/**
 * ポイント増減履歴から読んだ、入力した宛先の列。
 * 値のない列は`NULL`を読んだ`null`とする。
 */
export type StoredRecipientInputColumns = {
  [Column in keyof RecipientInputColumns]-?: NonNullable<RecipientInputColumns[Column]> | null;
};

/**
 * ポイント増減履歴に保存した列を、入力した宛先に戻す。
 * 宛先の種類がない行（本人が決まってから作った行）は`null`とする。
 * 種類と宛先の列の組み合わせは`CHECK`で保たれ、Providerは保存前に検証しているため、型だけを当てはめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ./recipient-input.test.ts
 */
export function recipientInputOfColumns(
  columns: StoredRecipientInputColumns,
): RecipientInput | null {
  switch (columns.recipientType) {
    case null:
      return null;
    case "URL":
      return { type: "URL", profileUrls: columns.recipientProfileUrls! };
    case "ACCOUNTS_USER":
      return {
        type: "ACCOUNTS_USER",
        accountsOrigin: columns.recipientAccountsOrigin!,
        accountsUserId: columns.recipientAccountsUserId!,
      };
    case "PROVIDER_ACCOUNT":
      return {
        type: "PROVIDER_ACCOUNT",
        provider: columns.recipientProvider as ProviderId,
        providerAccountId: columns.recipientProviderAccountId!,
      };
    case "PROVIDER_USERNAME":
      return {
        type: "PROVIDER_USERNAME",
        provider: columns.recipientProvider as ProviderId,
        providerUsername: columns.recipientProviderUsername!,
      };
  }
}

/**
 * 入力した宛先を、Accountsへ送る識別子の配列にする。
 * URL候補は入力の順に1候補1件とし、それ以外は1件とする。
 * 値は入力のまま送り、正規化と受付の判定はAccountsに任せる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 * @see ./recipient-input.test.ts
 */
export function accountsIdentifiersOf(input: RecipientInput): AccountsIdentifier[] {
  switch (input.type) {
    case "URL":
      return input.profileUrls.map((url) => ({ type: "url", url }));
    case "ACCOUNTS_USER":
      return [{ type: "accounts_user", accountsUserId: input.accountsUserId }];
    case "PROVIDER_ACCOUNT":
      return [
        { type: "provider_account", provider: input.provider, accountId: input.providerAccountId },
      ];
    case "PROVIDER_USERNAME":
      return [
        { type: "provider_username", provider: input.provider, username: input.providerUsername },
      ];
  }
}

// --------------------------------------------------

/**
 * 入力形式の検証を通ったURL候補を正規化する。
 * 検証で`normalizeProfileUrl`が受け付けない値を除くため、正規化できない値は呼び出し側の誤りとして例外にする。
 */
function requireNormalizedProfileUrl(url: string): string {
  const normalized = normalizeProfileUrl(url);
  if (normalized === null) throw new Error("Recipient profile URL is not acceptable.");
  return normalized;
}
