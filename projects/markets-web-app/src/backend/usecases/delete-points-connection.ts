import type { PointsConnectionRepository } from "./ports/points-connection-repository.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 本人のPoints連携を解除する。
 * 支払いが残りうるオークションがあれば、拒否する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#解除と再認可
 */
export async function deletePointsConnection(
  { pointsConnections }: { pointsConnections: PointsConnectionRepository },
  { userId, pointsConnectionId }: { userId: string; pointsConnectionId: string },
): Promise<void> {
  if (!(await pointsConnections.findByUser(userId, pointsConnectionId))) {
    throw new UseCaseError("RESOURCE_NOT_FOUND");
  }
  const { blockingAuctionIds } = await pointsConnections.unlink(pointsConnectionId);
  if (blockingAuctionIds.length > 0) {
    throw new UseCaseError("POINTS_UNLINK_BLOCKED", { auctionIds: blockingAuctionIds });
  }
}
