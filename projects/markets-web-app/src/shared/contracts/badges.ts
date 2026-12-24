import * as v from "valibot";

/**
 * Shields.ioのエンドポイントバッジの形式で返す、落札の記録。
 * @see https://shields.io/badges/endpoint-badge
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#公開api--shieldsioのバッジ
 */
export const badgeSchema = v.object({
  schemaVersion: v.literal(1),
  label: v.string(),
  message: v.string(),
  isError: v.pipe(v.boolean(), v.description("True if the user did not win the auction.")),
  cacheSeconds: v.optional(
    v.pipe(v.number(), v.description("How long Shields.io caches the badge of a winner.")),
  ),
});

export type Badge = v.InferOutput<typeof badgeSchema>;
