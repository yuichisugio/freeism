import BigNumber from "bignumber.js";

import { formatAmount } from "../money/amount";
import {
  type RecipientInput,
  recipientInputOfColumns,
  type StoredRecipientInputColumns,
} from "../recipients/recipient-input";
import { toRfc3339 } from "../time/rfc3339";
import type { ResolutionResult } from "./point-ledger-entry";

/**
 * 評価結果一覧に出す評価の種類（履歴の種別）。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidevaluations
 */
export const EVALUATION_RESULT_KINDS = ["DIRECT_EVALUATION", "SUBSTITUTION_EVALUATION"] as const;

export type EvaluationResultKind = (typeof EVALUATION_RESULT_KINDS)[number];

/**
 * 評価結果一覧の1件の元になる、評価の初回行と、その増減対象の全行の増減額。
 * 代用評価の操作者と通信IDは、行が参照する月別設定のバージョンから読んだ値とする。
 */
export interface EvaluationResultRow extends StoredRecipientInputColumns {
  id: string;
  entryType: EvaluationResultKind;
  evaluationMonth: string;
  evaluationAt: string | null;
  deltaAmount: BigNumber;
  targetDeltaAmounts: BigNumber[];
  resolutionResult: ResolutionResult | null;
  resolvedAccountsOrigin: string | null;
  resolvedAccountsUserId: string | null;
  userId: string | null;
  receivedAt: number | null;
  memo: string | null;
  actorUserId: string | null;
  requestId: string;
  createdAt: number;
}

/**
 * 評価結果一覧の1件。
 * 本人が決まってから作った代用評価には入力した宛先がないため、`recipient`を`null`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidevaluations
 */
export interface EvaluationResultItem {
  firstLedgerEntryId: string;
  kind: EvaluationResultKind;
  evaluationMonth: string;
  evaluationAt: string | null;
  initialAmount: string;
  currentAmount: string;
  recipient: RecipientInput | null;
  recipientResolution: {
    result: ResolutionResult;
    accountsOrigin: string | null;
    accountsUserId: string | null;
  } | null;
  recipientUserId: string | null;
  receiptStatus: "RECEIVED" | "UNCLAIMED";
  receivedAt: string | null;
  memo: string | null;
  actorUserId: string | null;
  requestId: string;
  createdAt: string;
}

// --------------------------------------------------

/**
 * 評価の初回行を、評価結果一覧の1件にする。
 * 現在額は、初回額と訂正差額（増減対象の全行の増減額）の合計とする。
 * 登録時の照合結果は直接評価の初回行にだけあり、代用評価では`null`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント増減履歴と集計値の保存
 * @see ../../http/routes/evaluation-result-routes.worker.test.ts
 */
export function describeEvaluationResult(row: EvaluationResultRow): EvaluationResultItem {
  return {
    firstLedgerEntryId: row.id,
    kind: row.entryType,
    evaluationMonth: row.evaluationMonth,
    evaluationAt: row.evaluationAt,
    initialAmount: formatAmount(row.deltaAmount),
    currentAmount: formatAmount(BigNumber.sum(...row.targetDeltaAmounts)),
    recipient: recipientInputOfColumns(row),
    recipientResolution:
      row.resolutionResult === null
        ? null
        : {
            result: row.resolutionResult,
            accountsOrigin: row.resolvedAccountsOrigin,
            accountsUserId: row.resolvedAccountsUserId,
          },
    recipientUserId: row.userId,
    receiptStatus: row.receivedAt === null ? "UNCLAIMED" : "RECEIVED",
    receivedAt: row.receivedAt === null ? null : toRfc3339(row.receivedAt),
    memo: row.memo,
    actorUserId: row.actorUserId,
    requestId: row.requestId,
    createdAt: toRfc3339(row.createdAt),
  };
}
