import type BigNumber from "bignumber.js";

import {
  DIRECT_EVALUATION_ENTRY_LIMIT,
  DIRECT_EVALUATION_MEMO_MAX_LENGTH,
} from "../../../shared/schemas/direct-evaluation";
import type { IdempotencyCompletion } from "../idempotency/idempotency-result";
import { formatAmount } from "../money/amount";
import type { ResolutionResult } from "../points/point-ledger-entry";
import type { RecipientInput } from "../recipients/recipient-input";

/**
 * 1回の確認・登録で受け付ける評価の件数と、メモの文字数（コードポイント数）の上限。
 * 画面のフォームと共通の値とする。
 */
export { DIRECT_EVALUATION_ENTRY_LIMIT, DIRECT_EVALUATION_MEMO_MAX_LENGTH };

/**
 * 確認・登録の要求の1件。
 * `evaluationAt`は`YYYY-MM`・`YYYY-MM-DD`・UTCのRFC 3339のどれかとし、`memo`はNFCへ正規化した値とする。
 */
export interface DirectEvaluationInput {
  recipient: RecipientInput;
  amount: BigNumber;
  evaluationAt: string;
  memo?: string;
}

/**
 * 評価の受領状態。
 * `RECEIVED`は登録時にPoints本人へ帰属した評価、`UNCLAIMED`は未受領の評価とする。
 */
export type ReceiptStatus = "RECEIVED" | "UNCLAIMED";

/**
 * 応答の照合結果。
 * `NO_MATCH`では、接続先とAccountsユーザーIDを`null`とする。
 */
export interface RecipientResolutionView {
  result: ResolutionResult;
  accountsOrigin: string | null;
  accountsUserId: string | null;
}

/**
 * 登録の要求の1件を、照合と連携の引き当てまで計画したもの。
 * `index`は要求の`entries`（CSVでは全行）での0から始まる位置、`recipientKey`は分配の受取先キーとする。
 * 即時受領は帰属する本人を持ち、照合済みの宛先は見つかった接続先を持つ。
 */
export interface PlannedDirectEvaluation {
  index: number;
  evaluationCriterionId: string;
  recipient: RecipientInput;
  amount: BigNumber;
  evaluationMonth: string;
  evaluationAt: string | null;
  memo: string | null;
  resolution:
    | { result: "MATCHED"; accountsOrigin: string; accountsUserId: string }
    | { result: "NO_MATCH" };
  receipt: { status: "RECEIVED"; userId: string } | { status: "UNCLAIMED" };
  recipientKey: string;
  resolvedAt: number;
}

/**
 * 利用者が確認した1件の項目。
 * `validationHash`の対象と、登録の応答・保存した結果の各件に使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価のapi
 */
export interface DirectEvaluationConfirmation {
  recipient: RecipientInput;
  amount: string;
  evaluationMonth: string;
  evaluationAt: string | null;
  memo: string | null;
  recipientResolution: RecipientResolutionView;
  receiptStatus: ReceiptStatus;
}

/**
 * 登録の応答と保存した結果の1件。
 */
export interface DirectEvaluationEntryView extends DirectEvaluationConfirmation {
  firstLedgerEntryId: string;
}

/**
 * 登録の応答と、冪等性の結果に保存する`data`。
 * `entries`は確定した件だけを、要求の`entries`の順に持つ。
 */
export interface DirectEvaluationResultData {
  evaluationCriterionId: string;
  entries: DirectEvaluationEntryView[];
  completion: IdempotencyCompletion;
}

/**
 * 年月だけの評価日時。
 */
const MONTH_PATTERN = /^\d{4}-(?:0[1-9]|1[0-2])$/;

/**
 * 日付と、UTCのRFC 3339の日時。
 */
const DATE_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?Z)?$/;

/**
 * 評価日時の入力が、`YYYY-MM`・暦にある`YYYY-MM-DD`・UTC（`Z`）のRFC 3339のどれかかを判定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1direct-evaluationspreview
 * @see ./direct-evaluation.test.ts
 */
export function isEvaluationAt(text: string): boolean {
  if (MONTH_PATTERN.test(text)) return true;
  const match = DATE_PATTERN.exec(text);
  if (match === null) return false;
  const [year, month, day] = match.slice(1, 4).map(Number) as [number, number, number];
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * 評価日時の入力から、評価対象月（`YYYY-MM`）を返す。
 */
export function evaluationMonthOf(evaluationAt: string): string {
  return evaluationAt.slice(0, 7);
}

/**
 * 評価日時の入力から、保存と応答に使う評価日時を返す。
 * 年月だけの入力は`null`とする。
 */
export function storedEvaluationAtOf(evaluationAt: string): string | null {
  return MONTH_PATTERN.test(evaluationAt) ? null : evaluationAt;
}

/**
 * 計画した件から、利用者が確認した項目を作る。
 */
export function confirmationOf(planned: PlannedDirectEvaluation): DirectEvaluationConfirmation {
  const { resolution } = planned;
  return {
    recipient: planned.recipient,
    amount: formatAmount(planned.amount),
    evaluationMonth: planned.evaluationMonth,
    evaluationAt: planned.evaluationAt,
    memo: planned.memo,
    recipientResolution:
      resolution.result === "MATCHED"
        ? resolution
        : { result: "NO_MATCH", accountsOrigin: null, accountsUserId: null },
    receiptStatus: planned.receipt.status,
  };
}

/**
 * 件が正の即時受領なら、分配を始め得る受取人として、帰属した本人のIDを返す。
 * 未受領と、0・負の評価は分配を始めないため、`null`を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配を始める時点
 */
export function distributionRecipientOf(planned: PlannedDirectEvaluation): string | null {
  return planned.receipt.status === "RECEIVED" && planned.amount.isGreaterThan(0)
    ? planned.receipt.userId
    : null;
}

/**
 * 件が、確定の後に分配を始めるかを判定する。
 * 正の即時受領で、受取人が確定の時刻で有効な自動分配の設定を持つ（`distributingUserIds`に含まれる）件だけが始める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配を始める時点
 */
export function startsDistribution(
  planned: PlannedDirectEvaluation,
  distributingUserIds: ReadonlySet<string>,
): boolean {
  const recipientUserId = distributionRecipientOf(planned);
  return recipientUserId !== null && distributingUserIds.has(recipientUserId);
}

/**
 * 計画した件の先頭から、1回の確定の単位を取り出す。
 * 分配を始めない件は`maxEntries`件までまとめ、分配を始める件はその1件で単位を閉じる。
 * 分配を始める件の分配は次の単位より先に終えるため、後の件は位置が後の新しい単位で確定する。
 * フォームは1要求が100件以下のため、上限はCSVの1,000行を分けるときに効く。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価のapi
 * @see ./direct-evaluation.test.ts
 */
export function takeCommitUnit<T extends PlannedDirectEvaluation>(
  planned: readonly T[],
  distributingUserIds: ReadonlySet<string>,
  maxEntries = DIRECT_EVALUATION_ENTRY_LIMIT,
): { unit: T[]; rest: T[] } {
  const distributing = planned
    .slice(0, maxEntries)
    .findIndex((entry) => startsDistribution(entry, distributingUserIds));
  const end = distributing === -1 ? Math.min(planned.length, maxEntries) : distributing + 1;
  return { unit: planned.slice(0, end), rest: planned.slice(end) };
}
