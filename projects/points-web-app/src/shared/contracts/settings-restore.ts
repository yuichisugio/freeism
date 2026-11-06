import * as v from "valibot";

import { decimalSchema } from "./decimal";
import { successBodySchema } from "./success-body";

/**
 * 設定の復元で反映する対象の種類と操作。
 * `sourcePath`は、ファイルの中の項目のドット区切りの位置（`settings.evaluationCriteria.0`など）とする。
 */
const restoreStepEntries = {
  targetType: v.picklist([
    "PROFILE",
    "POINT_PACKAGE_REGISTRATION",
    "EVALUATION_CRITERION",
    "POINT_PACKAGE",
    "EXCHANGE_RATE",
  ]),
  action: v.picklist(["CREATE", "UPDATE"]),
  sourcePath: v.string(),
};

/**
 * 設定の復元の確認の結果。
 * `plan`は反映する順の計画とする。
 * `pointPackageRegistration`は復元後の公式パッケージの全登録とし、新しく作るパッケージは`pointPackageId`を`null`にして`sourcePath`で示す。
 * `skipped`は反映せずに飛ばす項目とし、口座のない評価軸の金額の公開設定を`POINT_ACCOUNT_NOT_FOUND`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1mesettings-restorespreview
 */
const settingsRestorePreviewSchema = v.object({
  plan: v.array(
    v.object({
      order: v.pipe(v.number(), v.integer()),
      ...restoreStepEntries,
      currentVersion: v.nullable(v.pipe(v.number(), v.integer())),
    }),
  ),
  pointPackageRegistration: v.nullable(
    v.object({
      enabled: v.boolean(),
      distributionBasis: v.nullable(v.picklist(["PERCENT", "FIXED_AMOUNT"])),
      distributionValue: v.nullable(decimalSchema),
      targets: v.array(
        v.object({
          pointPackageId: v.nullable(v.string()),
          sourcePath: v.nullable(v.string()),
          weight: v.pipe(v.number(), v.integer()),
        }),
      ),
    }),
  ),
  skipped: v.array(
    v.object({ sourcePath: v.string(), code: v.literal("POINT_ACCOUNT_NOT_FOUND") }),
  ),
  validationHash: v.string(),
});

/**
 * 設定の復元の確認の結果の型。
 */
export type SettingsRestorePreview = v.InferOutput<typeof settingsRestorePreviewSchema>;

/**
 * 設定の復元の確認の成功の本文。
 */
export const settingsRestorePreviewBodySchema = v.pipe(
  successBodySchema(settingsRestorePreviewSchema),
  v.metadata({ ref: "SettingsRestorePreviewBody" }),
);

/**
 * 設定の復元の確定の結果。
 * 作成した評価軸・パッケージの`id`は、確定で発行した新しいIDとする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1mesettings-restores
 */
const settingsRestoreResultSchema = v.object({
  results: v.array(
    v.object({
      ...restoreStepEntries,
      id: v.nullable(v.string()),
      version: v.nullable(v.pipe(v.number(), v.integer())),
    }),
  ),
});

/**
 * 設定の復元の確定の結果の型。
 */
export type SettingsRestoreResult = v.InferOutput<typeof settingsRestoreResultSchema>;

/**
 * 設定の復元の確定の成功の本文。
 */
export const settingsRestoreResultBodySchema = v.pipe(
  successBodySchema(settingsRestoreResultSchema),
  v.metadata({ ref: "SettingsRestoreResultBody" }),
);
