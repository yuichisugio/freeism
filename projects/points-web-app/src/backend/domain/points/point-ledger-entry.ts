import type BigNumber from "bignumber.js";

/**
 * 分配の履歴の種別。
 * 分配元の引き落とし、受取人への加算、分配の不成立を表す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const DISTRIBUTION_ENTRY_TYPES = [
  "DISTRIBUTION_CREDIT",
  "DISTRIBUTION_DEBIT",
  "DISTRIBUTION_NOT_ESTABLISHED",
] as const;

/**
 * 分配の履歴の種別かを判定する。
 */
export function isDistributionEntryType(
  entryType: LedgerEntryType,
): entryType is (typeof DISTRIBUTION_ENTRY_TYPES)[number] {
  return (DISTRIBUTION_ENTRY_TYPES as readonly LedgerEntryType[]).includes(entryType);
}

/**
 * 評価対象月を必ず持つ履歴の種別（評価・代用評価・分配）。
 */
export const EVALUATION_MONTH_ENTRY_TYPES = [
  "DIRECT_EVALUATION",
  "SUBSTITUTION_EVALUATION",
  ...DISTRIBUTION_ENTRY_TYPES,
] as const;

/**
 * ポイント増減履歴の種別。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const LEDGER_ENTRY_TYPES = [
  ...EVALUATION_MONTH_ENTRY_TYPES,
  "TRANSFER_DEBIT",
  "TRANSFER_CREDIT",
  "EXCHANGE_DEBIT",
  "EXCHANGE_CREDIT",
  "SETTLEMENT_DEBIT",
] as const;

export type LedgerEntryType = (typeof LEDGER_ENTRY_TYPES)[number];

/**
 * 宛先の種類。
 * 種類ごとに、URL候補、Accounts originとユーザーID、Providerと固有ID、Providerとユーザー名を持つ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配結果と計算記録の保存
 */
export const RECIPIENT_TYPES = [
  "URL",
  "ACCOUNTS_USER",
  "PROVIDER_ACCOUNT",
  "PROVIDER_USERNAME",
] as const;

export type RecipientType = (typeof RECIPIENT_TYPES)[number];

/**
 * 直接評価の登録時の照合結果。
 */
export const RESOLUTION_RESULTS = ["MATCHED", "NO_MATCH"] as const;

export type ResolutionResult = (typeof RESOLUTION_RESULTS)[number];

/**
 * 交換で入力した額の基準。
 */
export const EXCHANGE_AMOUNT_BASES = ["SOURCE_AMOUNT", "TARGET_AMOUNT"] as const;

export type ExchangeAmountBasis = (typeof EXCHANGE_AMOUNT_BASES)[number];

/**
 * 追記するポイント増減履歴の1行。
 * 列は`point_ledger_entry`に対応し、`created_at`は確定の時刻、`version`は1で保存する。
 * 値のない任意の列は省略し、`isCorrection`を省略した行は訂正でない行とする。
 * 初回行は`targetLedgerEntryId`を自分の`id`にし、訂正差額の後続行は`previousLedgerEntryId`で直前の行につなぐ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント増減履歴と集計値の保存
 */
export interface NewLedgerEntry {
  id: string;
  entryType: LedgerEntryType;
  isCorrection?: boolean;
  evaluationCriterionId: string;
  deltaAmount: BigNumber;
  affectsEvaluationTotal: boolean;
  evaluationMonth?: string;
  evaluationAt?: string;
  originLedgerEntryId: string;
  targetLedgerEntryId: string;
  previousLedgerEntryId?: string;
  parentLedgerEntryId?: string;
  substitutionSourceLedgerEntryId?: string;
  correctionTriggerId?: string;
  monthlyEvaluationSettingVersionId?: string;
  recipientKey?: string;
  userId?: string;
  recipientType?: RecipientType;
  recipientProfileUrls?: string[];
  recipientAccountsOrigin?: string;
  recipientAccountsUserId?: string;
  recipientProvider?: string;
  recipientProviderAccountId?: string;
  recipientProviderUsername?: string;
  resolutionResult?: ResolutionResult;
  resolvedAccountsOrigin?: string;
  resolvedAccountsUserId?: string;
  resolvedAt?: number;
  receivedAt?: number;
  receiptAccountsOrigin?: string;
  receiptAccountsUserId?: string;
  receiptRequestId?: string;
  receiptRepresentativeLedgerEntryId?: string;
  receiptLastLedgerEntryId?: string;
  actorUserId?: string;
  requestId?: string;
  idempotencyKey?: string;
  inputRowNumber?: number;
  memo?: string;
  exchangeAmountBasis?: ExchangeAmountBasis;
  exchangeInputAmount?: BigNumber;
  settlementClientId?: string;
}
