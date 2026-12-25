import { fetchOwnPointsData } from "./points-data.ts";
import type { PointsConnectionRepository } from "./ports/points-connection-repository.ts";
import type { PointBalance, PointsGateway } from "./ports/points-gateway.ts";

/**
 * 本人のPoints名義が持つ、全評価軸の残高を返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#残高の取得
 */
export function listPointsBalances(
  {
    pointsConnections,
    pointsGateway,
  }: { pointsConnections: PointsConnectionRepository; pointsGateway: PointsGateway },
  input: { userId: string; pointsConnectionId: string },
): Promise<PointBalance[]> {
  return fetchOwnPointsData(pointsConnections, input, () =>
    pointsGateway.listBalances(input.pointsConnectionId),
  );
}
