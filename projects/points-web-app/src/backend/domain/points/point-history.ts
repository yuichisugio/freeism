import BigNumber from "bignumber.js";

import { formatAmount } from "../money/amount";
import { toRfc3339 } from "../time/rfc3339";
import type { LedgerEntryType } from "./point-ledger-entry";

/**
 * 履歴の1件の操作の種類。
 * 自動計算による訂正は、元の操作の種類とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1usersuseridhistory
 */
export const POINT_HISTORY_KINDS = [
  "DIRECT_EVALUATION",
  "SUBSTITUTION_EVALUATION",
  "DISTRIBUTION",
  "TRANSFER",
  "EXCHANGE",
  "SETTLEMENT",
] as const;

export type PointHistoryKind = (typeof POINT_HISTORY_KINDS)[number];

/**
 * ポイント増減履歴の種別ごとの、履歴の操作の種類。
 * 引き落とし・加算・分配の不成立を、それぞれの操作の種類へまとめる。
 */
export const HISTORY_KIND_OF_ENTRY_TYPE = {
  DIRECT_EVALUATION: "DIRECT_EVALUATION",
  SUBSTITUTION_EVALUATION: "SUBSTITUTION_EVALUATION",
  DISTRIBUTION_CREDIT: "DISTRIBUTION",
  DISTRIBUTION_DEBIT: "DISTRIBUTION",
  DISTRIBUTION_NOT_ESTABLISHED: "DISTRIBUTION",
  TRANSFER_DEBIT: "TRANSFER",
  TRANSFER_CREDIT: "TRANSFER",
  EXCHANGE_DEBIT: "EXCHANGE",
  EXCHANGE_CREDIT: "EXCHANGE",
  SETTLEMENT_DEBIT: "SETTLEMENT",
} as const satisfies Record<LedgerEntryType, PointHistoryKind>;

/**
 * 増減0でも履歴に出す、評価の初回行の種別。
 */
export const ZERO_VISIBLE_ENTRY_TYPES = [
  "DIRECT_EVALUATION",
  "SUBSTITUTION_EVALUATION",
] as const satisfies readonly LedgerEntryType[];

/**
 * 操作の種類にまとめる、ポイント増減履歴の種別を返す。
 */
export function entryTypesOfKind(kind: PointHistoryKind): LedgerEntryType[] {
  return (Object.keys(HISTORY_KIND_OF_ENTRY_TYPE) as LedgerEntryType[]).filter(
    (entryType) => HISTORY_KIND_OF_ENTRY_TYPE[entryType] === kind,
  );
}

/**
 * 本人に反映済みの、履歴に出すポイント増減履歴の1行。
 * 受領日時は対象の初回行の、評価対象月・評価日時は元取引の初回行の保存値とする。
 * 譲渡の行は、反対側の行の利用者を`counterpartyUserId`に持つ。
 * 精算の行は、元取引の初回行に保存した呼び出し元のClient IDと、そのクライアントの今の名前（削除後は`null`）を持つ。
 */
export interface PointHistoryRow {
  id: string;
  entryType: LedgerEntryType;
  isCorrection: boolean;
  createdAt: number;
  originLedgerEntryId: string;
  targetLedgerEntryId: string;
  previousLedgerEntryId: string | null;
  evaluationCriterionId: string;
  criterionName: string;
  deltaAmount: BigNumber;
  receivedAt: number;
  evaluationMonth: string | null;
  evaluationAt: string | null;
  counterpartyUserId: string | null;
  settlementClientId: string | null;
  settlementClientName: string | null;
}

/**
 * 訂正の前後の額を求めるために読む、増減対象の1行。
 */
export interface LedgerChainEntry {
  id: string;
  targetLedgerEntryId: string;
  previousLedgerEntryId: string | null;
  deltaAmount: BigNumber;
}

/**
 * 履歴の1件の、評価軸の増減。
 * 訂正前・訂正後の額は訂正で、受領日時は本人にだけ返す。
 */
export interface PointHistoryChange {
  evaluationCriterionId: string;
  name: string;
  deltaAmount: string;
  firstLedgerEntryId: string;
  previousAmount?: string;
  currentAmount?: string;
  receivedAt?: string;
}

/**
 * 精算したサービス。
 * クライアントの削除後は、名前を`null`とする。
 */
export interface SettlementClientView {
  clientId: string;
  name: string | null;
}

/**
 * 実行単位の履歴の1件。
 * 交換の適用倍率と譲渡の相手は本人にだけ返し、精算したサービスは公開の取得でも返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1usersuseridhistory
 */
export interface PointHistoryItem {
  kind: PointHistoryKind;
  isCorrection: boolean;
  occurredAt: string;
  evaluationMonth: string | null;
  evaluationAt: string | null;
  changes: PointHistoryChange[];
  exchangeMultiplier?: string;
  counterpartyUserId?: string;
  settlementClient?: SettlementClientView;
}

// --------------------------------------------------

/**
 * 実行単位の順に並んだ行を、確定日時・元取引・操作の種類・訂正かが同じ行ごとにまとめる。
 * @see ./point-history.test.ts
 */
export function groupHistoryUnits(rows: readonly PointHistoryRow[]): PointHistoryRow[][] {
  const units: PointHistoryRow[][] = [];
  for (const row of rows) {
    const unit = units.at(-1);
    if (unit !== undefined && isSameUnit(unit[0]!, row)) {
      unit.push(row);
    } else {
      units.push([row]);
    }
  }
  return units;
}

/**
 * 訂正の前後の額を求めるために行を読む、訂正の増減対象のIDを重複なく返す。
 */
export function correctionTargetIdsOf(units: readonly PointHistoryRow[][]): string[] {
  const targetIds = units
    .flat()
    .filter((row) => row.isCorrection)
    .map((row) => row.targetLedgerEntryId);
  return [...new Set(targetIds)];
}

/**
 * 実行単位の行を、履歴の1件の表示にする。
 * 受領日時・交換の適用倍率・譲渡の相手は、本人の取得でだけ返す。
 * 精算したサービスは、精算の履歴で本人・公開の両方に返す。
 * 訂正では、`chains`から増減対象の訂正前・訂正後の額を求める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1usersuseridhistory
 * @see ./point-history.test.ts
 */
export function describeHistoryUnit(
  unit: readonly PointHistoryRow[],
  chains: readonly LedgerChainEntry[],
  isOwner: boolean,
): PointHistoryItem {
  const first = unit[0]!;
  const kind = HISTORY_KIND_OF_ENTRY_TYPE[first.entryType];
  const exchangeMultiplier = isOwner && kind === "EXCHANGE" ? exchangeMultiplierIn(unit) : null;
  const counterpartyUserId = isOwner && kind === "TRANSFER" ? first.counterpartyUserId : null;
  const settlementClient =
    first.settlementClientId === null
      ? null
      : { clientId: first.settlementClientId, name: first.settlementClientName };
  return {
    kind,
    isCorrection: first.isCorrection,
    occurredAt: toRfc3339(first.createdAt),
    evaluationMonth: first.evaluationMonth,
    evaluationAt: first.evaluationAt,
    changes: unit.map((row) => describeChange(row, chains, isOwner)),
    ...(exchangeMultiplier === null ? {} : { exchangeMultiplier }),
    ...(counterpartyUserId === null ? {} : { counterpartyUserId }),
    ...(settlementClient === null ? {} : { settlementClient }),
  };
}

/**
 * 交換の適用倍率を、確定した実受取額÷実消費額で求める。
 * 交換は一組の整数倍で確定するため、この比は適用した倍率と一致する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換する機能
 */
export function exchangeMultiplierOf(
  consumedAmount: BigNumber,
  receivedAmount: BigNumber,
): BigNumber {
  return receivedAmount.dividedBy(consumedAmount);
}

// --------------------------------------------------

/**
 * 2つの行が、同じ実行単位に属するかを判定する。
 */
function isSameUnit(a: PointHistoryRow, b: PointHistoryRow): boolean {
  return (
    a.createdAt === b.createdAt &&
    a.originLedgerEntryId === b.originLedgerEntryId &&
    HISTORY_KIND_OF_ENTRY_TYPE[a.entryType] === HISTORY_KIND_OF_ENTRY_TYPE[b.entryType] &&
    a.isCorrection === b.isCorrection
  );
}

/**
 * 行を、履歴の1件の評価軸の増減にする。
 */
function describeChange(
  row: PointHistoryRow,
  chains: readonly LedgerChainEntry[],
  isOwner: boolean,
): PointHistoryChange {
  const correctionAmounts = row.isCorrection
    ? correctionAmountsOf(
        row,
        chains.filter((entry) => entry.targetLedgerEntryId === row.targetLedgerEntryId),
      )
    : null;
  return {
    evaluationCriterionId: row.evaluationCriterionId,
    name: row.criterionName,
    deltaAmount: formatAmount(row.deltaAmount),
    firstLedgerEntryId: row.targetLedgerEntryId,
    ...(correctionAmounts === null
      ? {}
      : {
          previousAmount: formatAmount(correctionAmounts.previousAmount),
          currentAmount: formatAmount(correctionAmounts.currentAmount),
        }),
    ...(isOwner ? { receivedAt: toRfc3339(row.receivedAt) } : {}),
  };
}

/**
 * 訂正の行の訂正前・訂正後の額を求める。
 * 訂正前の額は、直前の行から初回行まで`previousLedgerEntryId`をたどった増減の合計とする。
 * `chain`には、増減対象の行を渡す。
 */
function correctionAmountsOf(
  correction: { previousLedgerEntryId: string | null; deltaAmount: BigNumber },
  chain: readonly LedgerChainEntry[],
): { previousAmount: BigNumber; currentAmount: BigNumber } {
  const entriesById = new Map(chain.map((entry) => [entry.id, entry]));
  let previousAmount = new BigNumber(0);
  let previousId = correction.previousLedgerEntryId;
  while (previousId !== null) {
    // 増減対象の全行を渡すため、たどる直前の行は必ずある。
    const entry = entriesById.get(previousId)!;
    previousAmount = previousAmount.plus(entry.deltaAmount);
    previousId = entry.previousLedgerEntryId;
  }
  return { previousAmount, currentAmount: previousAmount.plus(correction.deltaAmount) };
}

/**
 * 交換の引き落とし行と加算行から、適用倍率の文字列を求める。
 * 本人の取得では、同じ交換の両方の行が同じ実行単位にある。
 */
function exchangeMultiplierIn(unit: readonly PointHistoryRow[]): string {
  const amountOf = (entryType: LedgerEntryType) =>
    unit.find((row) => row.entryType === entryType)!.deltaAmount;
  return formatAmount(
    exchangeMultiplierOf(amountOf("EXCHANGE_DEBIT").negated(), amountOf("EXCHANGE_CREDIT")),
  );
}
