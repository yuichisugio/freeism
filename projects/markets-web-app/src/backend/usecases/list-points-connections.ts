import type { PointsConnectionRepository } from "./ports/points-connection-repository.ts";
import type { PointsProvider } from "./ports/points-provider.ts";

/**
 * 本人のPoints連携を、解除済みと確定失効も含めて返す。
 * 設定から消えた接続先は、表示名の代わりに`providerId`を返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#連携と残高のapi
 */
export async function listPointsConnections(
  {
    pointsConnections,
    pointsProviders,
  }: {
    pointsConnections: PointsConnectionRepository;
    pointsProviders: readonly PointsProvider[];
  },
  { userId }: { userId: string },
) {
  const connections = await pointsConnections.listByUser(userId);
  return connections.map(({ id, providerId, pointsUserId, isActive }) => ({
    pointsConnectionId: id,
    providerId,
    providerDisplayName:
      pointsProviders.find((provider) => provider.providerId === providerId)?.displayName ??
      providerId,
    pointsUserId,
    isActive,
  }));
}
