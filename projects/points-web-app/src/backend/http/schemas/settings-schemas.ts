import * as v from "valibot";

import {
  AUTO_DISTRIBUTION_TARGET_LIMIT,
  DISTRIBUTION_BASES,
} from "../../domain/auto-distribution/auto-distribution-setting";
import {
  AUTO_DISTRIBUTION_MODES,
  EVALUATION_CRITERION_STATUSES,
} from "../../domain/evaluation-criteria/evaluation-criterion";
import {
  POINT_PACKAGE_COMPONENT_LIMIT,
  POINT_PACKAGE_STATUSES,
  type PointPackageComponent,
} from "../../domain/point-packages/point-package";
import {
  amountSchema,
  evaluationCriterionDescriptionSchema,
  evaluationCriterionNameSchema,
  pointPackageDescriptionTextSchema,
  pointPackageNameSchema,
  positiveAmountSchema,
  relatedUrlSchema,
} from "../request-schemas";

// --------------------------------------------------
// 評価軸

/**
 * 名前と説明を除く、評価軸の作成と更新で共通の設定の項目。
 * どの項目も任意とし、`null`は受け付けない。
 * 最小単位は書式と桁数を検査してから十進数へ変え、正の値に限る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1evaluation-criteria
 */
export const evaluationCriterionSettingEntries = {
  relatedUrl: v.optional(relatedUrlSchema),
  status: v.optional(v.picklist(EVALUATION_CRITERION_STATUSES)),
  isPublic: v.optional(v.boolean()),
  transferEnabled: v.optional(v.boolean()),
  exchangeEnabled: v.optional(v.boolean()),
  buyNowEnabled: v.optional(v.boolean()),
  autoDistributionMode: v.optional(v.picklist(AUTO_DISTRIBUTION_MODES)),
  minimumUnit: v.optional(positiveAmountSchema),
};

/**
 * 評価軸の作成が受け付ける本文。
 */
export const evaluationCriterionCreateSchema = v.object({
  name: evaluationCriterionNameSchema,
  description: evaluationCriterionDescriptionSchema,
  ...evaluationCriterionSettingEntries,
});

// --------------------------------------------------
// パッケージ

/**
 * パッケージの説明。
 * 説明の文字列か`null`とし、空文字は`null`にする。
 */
const pointPackageDescriptionSchema = v.pipe(
  v.nullable(pointPackageDescriptionTextSchema),
  v.transform((description) => (description === "" ? null : description)),
);

/**
 * 構成要素の割合。
 * 正の安全整数とする。
 */
const componentWeightSchema = v.pipe(v.number(), v.safeInteger(), v.minValue(1));

/**
 * パッケージの全構成。
 * 1〜1,000件とし、配列の順を表示順として、種類とIDの組の構成要素にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1point-packages
 */
export const pointPackageComponentsSchema = v.pipe(
  v.array(
    v.variant("type", [
      v.object({
        type: v.literal("AXIS"),
        evaluationCriterionId: v.pipe(v.string(), v.nonEmpty()),
        weight: componentWeightSchema,
      }),
      v.object({
        type: v.literal("PACKAGE"),
        pointPackageId: v.pipe(v.string(), v.nonEmpty()),
        weight: componentWeightSchema,
      }),
    ]),
  ),
  v.minLength(1),
  v.maxLength(POINT_PACKAGE_COMPONENT_LIMIT),
  v.transform((components) =>
    components.map((component): PointPackageComponent => ({
      type: component.type,
      id: component.type === "AXIS" ? component.evaluationCriterionId : component.pointPackageId,
      weight: component.weight,
    })),
  ),
);

/**
 * 名前と構成を除く、パッケージの作成と更新で共通の設定の項目。
 * どの項目も任意とし、説明のほかは`null`を受け付けない。
 */
export const pointPackageSettingEntries = {
  description: v.optional(pointPackageDescriptionSchema),
  relatedUrl: v.optional(relatedUrlSchema),
  status: v.optional(v.picklist(POINT_PACKAGE_STATUSES)),
  isPublic: v.optional(v.boolean()),
};

/**
 * パッケージの作成が受け付ける本文。
 */
export const pointPackageCreateSchema = v.object({
  name: pointPackageNameSchema,
  components: pointPackageComponentsSchema,
  ...pointPackageSettingEntries,
});

// --------------------------------------------------
// 公式パッケージ・自動分配の設定

/**
 * 分配する割合または固定額。
 * 金額の文字列と同じ書式と桁数を検査してから十進数へ変え、0以上に限る。
 * 割合の上限は、決め方と合わせて検査する。
 */
const distributionValueSchema = v.pipe(
  amountSchema,
  v.check((value) => value.isGreaterThanOrEqualTo(0)),
);

/**
 * 登録する公式パッケージと配分割合。
 * 配分割合は正の安全整数とする。
 */
const autoDistributionTargetSchema = v.object({
  pointPackageId: v.pipe(v.string(), v.nonEmpty()),
  weight: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
});

/**
 * 公式パッケージ・自動分配の設定の全体。
 * 登録は0〜100件とし、同じパッケージを重ねて指定した2件目以降の要素を入力エラーの項目とする。
 * 決め方と値は組で指定し、有効にするときは必須とする。
 * 有効にできるのは登録が1件以上のときだけとし、`PERCENT`の値は100以下とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#put-apiv1meauto-distribution-setting
 */
export const autoDistributionSettingSchema = v.pipe(
  v.object({
    enabled: v.boolean(),
    distributionBasis: v.optional(v.picklist(DISTRIBUTION_BASES)),
    distributionValue: v.optional(distributionValueSchema),
    targets: v.pipe(
      v.array(autoDistributionTargetSchema),
      v.maxLength(AUTO_DISTRIBUTION_TARGET_LIMIT),
      v.checkItems(
        (target, index, targets) =>
          targets.findIndex((other) => other.pointPackageId === target.pointPackageId) === index,
      ),
    ),
  }),
  v.forward(
    v.check(
      (setting) =>
        (setting.distributionBasis === undefined) === (setting.distributionValue === undefined),
    ),
    ["distributionValue"],
  ),
  v.forward(
    v.check((setting) => !setting.enabled || setting.distributionBasis !== undefined),
    ["distributionBasis"],
  ),
  v.forward(
    v.check((setting) => !setting.enabled || setting.targets.length > 0),
    ["targets"],
  ),
  v.forward(
    v.check(
      (setting) =>
        setting.distributionBasis !== "PERCENT" ||
        setting.distributionValue === undefined ||
        setting.distributionValue.isLessThanOrEqualTo(100),
    ),
    ["distributionValue"],
  ),
);

// --------------------------------------------------
// プロフィール

/**
 * 区画の公開設定。
 * `null`は受け付けない。
 */
const visibilitySchema = v.optional(v.boolean());

/**
 * 1つ以上の項目を持つオブジェクト。
 * 省いた項目は出力に含めないため、送った項目の数で判定する。
 */
function nonEmptyObject<const TEntries extends v.ObjectEntries>(entries: TEntries) {
  return v.pipe(v.object(entries), v.minEntries(1));
}

/**
 * 評価軸ごとの金額の公開設定の1件。
 * 残高と累計評価額の公開設定の少なくとも一方を持つ。
 */
const pointAmountVisibilitySchema = v.pipe(
  v.object({
    evaluationCriterionId: v.string(),
    isBalancePublic: visibilitySchema,
    isEvaluationTotalPublic: visibilitySchema,
  }),
  v.check(
    (item) => item.isBalancePublic !== undefined || item.isEvaluationTotalPublic !== undefined,
  ),
);

/**
 * 本人のプロフィールの設定。
 * 取得の応答と同じ入れ子の形とし、全体と各区画のどれも少なくとも1つの項目を持つ。
 * 表示名・説明はNFCへ正規化してから、Unicodeのコードポイント数で上限を検査する。
 * 金額の公開設定は、評価軸を重ねずに1件以上`maxPointItems`件以下とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#本人のプロフィール設定api
 */
export function profileSettingsSchema(maxPointItems: number) {
  return nonEmptyObject({
    isPublic: visibilitySchema,
    basicInfo: v.optional(
      nonEmptyObject({
        isPublic: visibilitySchema,
        name: v.optional(
          v.pipe(v.string(), v.normalize("NFC"), v.nonEmpty(), v.maxCodePoints(100)),
        ),
        description: v.optional(v.pipe(v.string(), v.normalize("NFC"), v.maxCodePoints(500))),
      }),
    ),
    points: v.optional(
      nonEmptyObject({
        isPublic: visibilitySchema,
        items: v.optional(
          v.pipe(
            v.array(pointAmountVisibilitySchema),
            v.minLength(1),
            v.maxLength(maxPointItems),
            v.check(
              (items) =>
                new Set(items.map((item) => item.evaluationCriterionId)).size === items.length,
            ),
          ),
        ),
      }),
    ),
    pointPackages: v.optional(nonEmptyObject({ isPublic: visibilitySchema })),
    connections: v.optional(nonEmptyObject({ isPublic: visibilitySchema })),
    history: v.optional(nonEmptyObject({ isPublic: visibilitySchema })),
  });
}
