import * as v from "valibot";

import { exchangeViewEntries } from "./exchange";
import { successBodySchema } from "./success-body";
import { transferViewEntries } from "./transfer";

/**
 * ポイントの増減を伴うCSVの検証の内容。
 * 行ごとの確認結果、評価軸ごとの増減額の正負別の合計、同じ内容の新規行の組と、確認内容の検証値を持つ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
function csvPreviewSchema<TRow extends v.ObjectEntries>(rowEntries: TRow) {
  return v.object({
    rowCount: v.pipe(v.number(), v.integer()),
    rows: v.array(v.object({ row: v.pipe(v.number(), v.integer()), ...rowEntries })),
    amountTotals: v.array(
      v.object({
        evaluationCriterionId: v.string(),
        positiveTotal: v.string(),
        negativeTotal: v.string(),
      }),
    ),
    duplicateGroups: v.array(
      v.object({
        rows: v.array(v.pipe(v.number(), v.integer())),
        totalAmount: v.nullable(v.string()),
      }),
    ),
    validationHash: v.string(),
  });
}

/**
 * 交換のCSVの検証の内容。
 * 行の交換後の残高は、その行までを確定した後の値とする。
 */
const exchangeCsvPreviewSchema = csvPreviewSchema(exchangeViewEntries);

/**
 * 交換のCSVの検証の内容の型。
 */
export type ExchangeCsvPreview = v.InferOutput<typeof exchangeCsvPreviewSchema>;

/**
 * 交換のCSVの検証の成功の本文。
 */
export const exchangeCsvPreviewBodySchema = v.pipe(
  successBodySchema(exchangeCsvPreviewSchema),
  v.metadata({ ref: "ExchangeCsvPreviewBody" }),
);

/**
 * 譲渡のCSVの検証の内容。
 * 行の`balanceAfter`は、その行までを確定した後の送信者の残高とする。
 */
const transferCsvPreviewSchema = csvPreviewSchema(transferViewEntries);

/**
 * 譲渡のCSVの検証の内容の型。
 */
export type TransferCsvPreview = v.InferOutput<typeof transferCsvPreviewSchema>;

/**
 * 譲渡のCSVの検証の成功の本文。
 */
export const transferCsvPreviewBodySchema = v.pipe(
  successBodySchema(transferCsvPreviewSchema),
  v.metadata({ ref: "TransferCsvPreviewBody" }),
);

/**
 * ポイントの増減を伴うCSVの確定の進み具合と、これまでに確定した行。
 * 譲渡・交換の行の`firstLedgerEntryId`は、引き落としの行のIDとする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 */
const ledgerCsvCommitSchema = v.object({
  completion: v.picklist(["COMPLETED", "INCOMPLETE"]),
  completedRowCount: v.pipe(v.number(), v.integer()),
  lastCompletedRow: v.nullable(v.pipe(v.number(), v.integer())),
  results: v.array(
    v.object({ row: v.pipe(v.number(), v.integer()), firstLedgerEntryId: v.string() }),
  ),
});

/**
 * ポイントの増減を伴うCSVの確定の型。
 */
export type LedgerCsvCommit = v.InferOutput<typeof ledgerCsvCommitSchema>;

/**
 * 譲渡・交換のCSVの確定の成功の本文。
 */
export const ledgerCsvCommitBodySchema = v.pipe(
  successBodySchema(ledgerCsvCommitSchema),
  v.metadata({ ref: "LedgerCsvCommitBody" }),
);
