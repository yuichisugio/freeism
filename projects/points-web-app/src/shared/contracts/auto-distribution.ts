import * as v from "valibot";

import { decimalSchema } from "./decimal";
import { successBodySchema } from "./success-body";

/**
 * 保存した公式パッケージ・自動分配の設定。
 * 未設定の値は`null`とし、配分割合は最大公約数で正規化した値とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#put-apiv1meauto-distribution-setting
 */
const autoDistributionSettingSchema = v.object({
  enabled: v.nullable(v.boolean()),
  distributionBasis: v.nullable(v.picklist(["PERCENT", "FIXED_AMOUNT"])),
  distributionValue: v.nullable(decimalSchema),
  targets: v.array(
    v.object({ pointPackageId: v.string(), weight: v.pipe(v.number(), v.integer()) }),
  ),
  effectiveAt: v.nullable(v.string()),
});

/**
 * 保存した公式パッケージ・自動分配の設定の型。
 */
export type AutoDistributionSetting = v.InferOutput<typeof autoDistributionSettingSchema>;

/**
 * 公式パッケージ・自動分配の設定の保存の成功の本文。
 */
export const autoDistributionSettingBodySchema = v.pipe(
  successBodySchema(autoDistributionSettingSchema),
  v.metadata({ ref: "AutoDistributionSettingBody" }),
);
