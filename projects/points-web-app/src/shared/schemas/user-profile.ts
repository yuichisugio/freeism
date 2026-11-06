import * as v from "valibot";

import { boundedArray, idSchema } from "./common";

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
    evaluationCriterionId: idSchema,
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
 * 金額の公開設定は、評価軸を重ねずに1件以上`maxPointItems`件以下とし、上限を超えた誤りのコードを`limitMessage`で指定できる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#本人のプロフィール設定api
 */
export function profileSettingsSchema(maxPointItems: number, limitMessage?: string) {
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
            boundedArray(pointAmountVisibilitySchema, maxPointItems, limitMessage),
            v.minLength(1),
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

/**
 * 本人のプロフィールの設定で指定できる、金額の公開設定の最大件数。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#本人のプロフィール設定api
 */
const PROFILE_POINT_ITEM_LIMIT = 100;

/**
 * 本人のプロフィールの設定が受け付ける本文。
 */
export const userProfilePatchSchema = profileSettingsSchema(PROFILE_POINT_ITEM_LIMIT);
