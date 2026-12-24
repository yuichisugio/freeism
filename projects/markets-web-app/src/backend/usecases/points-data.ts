import type { PointsConnectionRepository } from "./ports/points-connection-repository.ts";
import type { PointsFailure, PointsResult } from "./ports/points-gateway.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 本人の連携であることを確かめてから、Pointsの情報を取得する。
 * 取得できなければ、業務の失敗にする。
 */
export async function fetchOwnPointsData<Data>(
  pointsConnections: PointsConnectionRepository,
  { userId, pointsConnectionId }: { userId: string; pointsConnectionId: string },
  fetchData: () => Promise<PointsResult<Data>>,
): Promise<Data> {
  if (!(await pointsConnections.findByUser(userId, pointsConnectionId))) {
    throw new UseCaseError("RESOURCE_NOT_FOUND");
  }
  const result = await fetchData();
  if (result.outcome !== "SUCCEEDED") throw toUseCaseError(result);
  return result.data;
}

// --------------------------------------------------

/** Pointsから取得できなかった理由を、業務の失敗に変える。 */
export function toUseCaseError(failure: PointsFailure): UseCaseError {
  if (failure.outcome === "LINK_REQUIRED") return new UseCaseError("POINTS_LINK_REQUIRED");
  const { retryAfter, cause } = failure;
  return new UseCaseError("DEPENDENCY_UNAVAILABLE", { retryAfter }, { cause });
}
