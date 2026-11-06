import * as v from "valibot";

import { decimalSchema } from "./decimal";
import { exchangeViewEntries } from "./exchange";
import { exchangeRateChangeSchema } from "./exchange-rates";
import { monthlyEvaluationPreviewMonthSchema } from "./monthly-evaluation-setting";
import { TARGET_STATUSES } from "./point-package";
import { RECEIPT_STATUSES, recipientResolutionSchema } from "./recipient";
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
        positiveTotal: decimalSchema,
        negativeTotal: decimalSchema,
      }),
    ),
    duplicateGroups: v.array(
      v.object({
        rows: v.array(v.pipe(v.number(), v.integer())),
        totalAmount: v.nullable(decimalSchema),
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
 * 直接評価のCSVの検証の内容。
 * 行は、直接評価の確認の1件に評価軸のIDを加えた項目を持つ。
 */
const directEvaluationCsvPreviewSchema = csvPreviewSchema({
  evaluationCriterionId: v.string(),
  amount: decimalSchema,
  evaluationMonth: v.string(),
  evaluationAt: v.nullable(v.string()),
  recipientResolution: recipientResolutionSchema,
  receiptStatus: v.picklist(RECEIPT_STATUSES),
});

/**
 * 直接評価のCSVの検証の内容の型。
 */
export type DirectEvaluationCsvPreview = v.InferOutput<typeof directEvaluationCsvPreviewSchema>;

/**
 * 直接評価のCSVの検証の成功の本文。
 */
export const directEvaluationCsvPreviewBodySchema = v.pipe(
  successBodySchema(directEvaluationCsvPreviewSchema),
  v.metadata({ ref: "DirectEvaluationCsvPreviewBody" }),
);

/**
 * 月別評価方式のCSVの検証の内容。
 * 行は、付与先の評価軸のIDと試算の1か月を持ち、受取先ごとの増減は持たない。
 */
const monthlyEvaluationSettingCsvPreviewSchema = csvPreviewSchema({
  evaluationCriterionId: v.string(),
  ...monthlyEvaluationPreviewMonthSchema.entries,
});

/**
 * 月別評価方式のCSVの検証の内容の型。
 */
export type MonthlyEvaluationSettingCsvPreview = v.InferOutput<
  typeof monthlyEvaluationSettingCsvPreviewSchema
>;

/**
 * 月別評価方式のCSVの検証の成功の本文。
 */
export const monthlyEvaluationSettingCsvPreviewBodySchema = v.pipe(
  successBodySchema(monthlyEvaluationSettingCsvPreviewSchema),
  v.metadata({ ref: "MonthlyEvaluationSettingCsvPreviewBody" }),
);

/**
 * ポイントの増減を伴うCSVの確定の進み具合と、これまでに確定した行。
 * 直接評価の行の`firstLedgerEntryId`は評価の初回行、譲渡・交換の行は引き落としの行のIDとし、月別評価方式の行は`null`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 */
const ledgerCsvCommitSchema = v.object({
  completion: v.picklist(["COMPLETED", "INCOMPLETE"]),
  completedRowCount: v.pipe(v.number(), v.integer()),
  lastCompletedRow: v.nullable(v.pipe(v.number(), v.integer())),
  results: v.array(
    v.object({ row: v.pipe(v.number(), v.integer()), firstLedgerEntryId: v.nullable(v.string()) }),
  ),
});

/**
 * ポイントの増減を伴うCSVの確定の型。
 */
export type LedgerCsvCommit = v.InferOutput<typeof ledgerCsvCommitSchema>;

/**
 * ポイントの増減を伴うCSVの確定の成功の本文。
 */
export const ledgerCsvCommitBodySchema = v.pipe(
  successBodySchema(ledgerCsvCommitSchema),
  v.metadata({ ref: "LedgerCsvCommitBody" }),
);

// --------------------------------------------------
// 評価軸・パッケージ・交換倍率のCSV

/**
 * 評価軸・パッケージ・交換倍率のCSVの検証の内容。
 * 行ごとの確認結果、作成・更新・削除の件数、同じ名前の新規行の組と、確認内容の検証値を持つ。
 * 同じ名前の新規行の組は、金額を扱わないため`totalAmount`を`null`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
function csvChangePreviewSchema<TRow extends v.GenericSchema>(row: TRow) {
  return v.object({
    rowCount: v.pipe(v.number(), v.integer()),
    rows: v.array(row),
    summary: v.object({
      createCount: v.pipe(v.number(), v.integer()),
      updateCount: v.pipe(v.number(), v.integer()),
      deleteCount: v.pipe(v.number(), v.integer()),
    }),
    duplicateGroups: v.array(
      v.object({
        rows: v.array(v.pipe(v.number(), v.integer())),
        totalAmount: v.nullable(decimalSchema),
      }),
    ),
    validationHash: v.string(),
  });
}

/**
 * 作成・更新の行の`action`。
 */
const SAVE_ACTIONS = ["CREATE", "UPDATE"] as const;

/**
 * 評価軸・パッケージのCSVの行の位置と、照らす`version`。
 * 作成の行は、IDと`expectedVersion`を`null`とする。
 */
const targetRowEntries = {
  row: v.pipe(v.number(), v.integer()),
  expectedVersion: v.nullable(v.pipe(v.number(), v.integer())),
};

/**
 * 評価軸のCSVの行。
 * 作成・更新の行は確定後の全設定を、削除の行は対象の名前を持つ。
 */
const evaluationCriterionCsvRowSchema = v.variant("action", [
  v.object({
    ...targetRowEntries,
    evaluationCriterionId: v.nullable(v.string()),
    action: v.picklist(SAVE_ACTIONS),
    name: v.string(),
    description: v.string(),
    relatedUrl: v.array(v.string()),
    status: v.picklist(TARGET_STATUSES),
    isPublic: v.boolean(),
    transferEnabled: v.boolean(),
    exchangeEnabled: v.boolean(),
    buyNowEnabled: v.boolean(),
    autoDistributionMode: v.picklist(["OWN_SHARE", "ADDITIONAL_ISSUANCE"]),
    minimumUnit: decimalSchema,
  }),
  v.object({
    ...targetRowEntries,
    evaluationCriterionId: v.nullable(v.string()),
    action: v.literal("DELETE"),
    name: v.string(),
  }),
]);

/**
 * 評価軸のCSVの検証の内容。
 */
const evaluationCriterionCsvPreviewSchema = csvChangePreviewSchema(evaluationCriterionCsvRowSchema);

/**
 * 評価軸のCSVの検証の内容の型。
 */
export type EvaluationCriterionCsvPreview = v.InferOutput<
  typeof evaluationCriterionCsvPreviewSchema
>;

/**
 * 評価軸のCSVの検証の成功の本文。
 */
export const evaluationCriterionCsvPreviewBodySchema = v.pipe(
  successBodySchema(evaluationCriterionCsvPreviewSchema),
  v.metadata({ ref: "EvaluationCriterionCsvPreviewBody" }),
);

/**
 * パッケージのCSVの行。
 * 作成・更新の行は割合を正規化した全設定と全構成を、削除の行は対象の名前を持つ。
 */
const pointPackageCsvRowSchema = v.variant("action", [
  v.object({
    ...targetRowEntries,
    pointPackageId: v.nullable(v.string()),
    action: v.picklist(SAVE_ACTIONS),
    name: v.string(),
    description: v.nullable(v.string()),
    relatedUrl: v.array(v.string()),
    status: v.picklist(TARGET_STATUSES),
    isPublic: v.boolean(),
    components: v.array(
      v.object({
        type: v.picklist(["AXIS", "PACKAGE"]),
        id: v.string(),
        weight: v.pipe(v.number(), v.integer()),
      }),
    ),
  }),
  v.object({
    ...targetRowEntries,
    pointPackageId: v.nullable(v.string()),
    action: v.literal("DELETE"),
    name: v.string(),
  }),
]);

/**
 * パッケージのCSVの検証の内容。
 */
const pointPackageCsvPreviewSchema = csvChangePreviewSchema(pointPackageCsvRowSchema);

/**
 * パッケージのCSVの検証の内容の型。
 */
export type PointPackageCsvPreview = v.InferOutput<typeof pointPackageCsvPreviewSchema>;

/**
 * パッケージのCSVの検証の成功の本文。
 */
export const pointPackageCsvPreviewBodySchema = v.pipe(
  successBodySchema(pointPackageCsvPreviewSchema),
  v.metadata({ ref: "PointPackageCsvPreviewBody" }),
);

/**
 * 交換倍率のCSVの検証の内容。
 * 行は、交換倍率のまとめての設定の1件の結果と同じ項目を持つ。
 */
const exchangeRateCsvPreviewSchema = csvChangePreviewSchema(
  v.object({ row: v.pipe(v.number(), v.integer()), ...exchangeRateChangeSchema.entries }),
);

/**
 * 交換倍率のCSVの検証の内容の型。
 */
export type ExchangeRateCsvPreview = v.InferOutput<typeof exchangeRateCsvPreviewSchema>;

/**
 * 交換倍率のCSVの検証の成功の本文。
 */
export const exchangeRateCsvPreviewBodySchema = v.pipe(
  successBodySchema(exchangeRateCsvPreviewSchema),
  v.metadata({ ref: "ExchangeRateCsvPreviewBody" }),
);

/**
 * 評価軸・パッケージ・交換倍率のCSVの確定の結果。
 * 全行を一括で確定するため、常に`COMPLETED`とする。
 * 削除の行と交換倍率の`id`、削除の行の`version`は`null`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 */
const csvChangeCommitSchema = v.object({
  completion: v.picklist(["COMPLETED", "INCOMPLETE"]),
  completedRowCount: v.pipe(v.number(), v.integer()),
  lastCompletedRow: v.nullable(v.pipe(v.number(), v.integer())),
  results: v.array(
    v.object({
      row: v.pipe(v.number(), v.integer()),
      action: v.picklist(["CREATE", "UPDATE", "DELETE"]),
      id: v.nullable(v.string()),
      version: v.nullable(v.pipe(v.number(), v.integer())),
    }),
  ),
});

/**
 * 評価軸・パッケージ・交換倍率のCSVの確定の結果の型。
 */
export type CsvChangeCommit = v.InferOutput<typeof csvChangeCommitSchema>;

/**
 * 評価軸・パッケージ・交換倍率のCSVの確定の成功の本文。
 */
export const csvChangeCommitBodySchema = v.pipe(
  successBodySchema(csvChangeCommitSchema),
  v.metadata({ ref: "CsvChangeCommitBody" }),
);
