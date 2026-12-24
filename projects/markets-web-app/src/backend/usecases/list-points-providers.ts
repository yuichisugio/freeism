import type { PointsProvider } from "./ports/points-provider.ts";

/**
 * 設定に書いたPointsの接続先を、書いた順に返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#連携と残高のapi
 */
export function listPointsProviders({
  pointsProviders,
}: {
  pointsProviders: readonly PointsProvider[];
}) {
  return pointsProviders.map(({ providerId, displayName, acceptsNewAuctions }) => ({
    providerId,
    providerDisplayName: displayName,
    acceptsNewAuctions,
  }));
}
