import * as v from "valibot";

/**
 * Pointsの接続先。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#連携と残高のapi
 */
export const pointsProviderSchema = v.object({
  providerId: v.string(),
  providerDisplayName: v.string(),
  acceptsNewAuctions: v.boolean(),
});

export type PointsProvider = v.InferOutput<typeof pointsProviderSchema>;
