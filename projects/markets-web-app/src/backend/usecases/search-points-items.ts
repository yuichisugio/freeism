import { fetchOwnPointsData } from "./points-data.ts";
import type { Page } from "./ports/page.ts";
import type { PointsConnectionRepository } from "./ports/points-connection-repository.ts";
import type { PointsGateway, PointsSearchItem } from "./ports/points-gateway.ts";

/**
 * 本人のPoints名義で、出品に使える有効なパッケージと評価軸を検索する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#連携と残高のapi
 */
export function searchPointsItems(
  {
    pointsConnections,
    pointsGateway,
  }: { pointsConnections: PointsConnectionRepository; pointsGateway: PointsGateway },
  {
    q,
    page,
    ...connection
  }: { userId: string; pointsConnectionId: string; q?: string; page: number },
): Promise<Page<PointsSearchItem>> {
  return fetchOwnPointsData(pointsConnections, connection, () =>
    pointsGateway.searchItems(connection.pointsConnectionId, { q, page }),
  );
}
