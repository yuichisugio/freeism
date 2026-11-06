import {
  correctionTargetIdsOf,
  describeHistoryUnit,
  groupHistoryUnits,
  type PointHistoryItem,
  type PointHistoryKind,
} from "../../domain/points/point-history";
import { canViewProfile } from "../../domain/users/points-user";
import type { PointHistoryRepository } from "../ports/point-history-repository";
import type { UserRepository } from "../ports/user-repository";
import { UsecaseError } from "../usecase-error";

/**
 * 履歴の1ページの件数。
 */
const POINT_HISTORY_PAGE_SIZE = 20;

/**
 * 閲覧者に見せてよい範囲で、利用者の履歴を新しい順に1ページ返す。
 * 本人には公開設定によらず全部の履歴を、他人には公開した評価軸・金額に当たる増減だけを返す。
 * 存在しない・退会済みの利用者と、他人の非公開プロフィール・非公開の履歴区画は`RESOURCE_NOT_FOUND`とする。
 * 未ログインの閲覧者は`viewerId`を`null`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1usersuseridhistory
 * @see ../../http/routes/point-history-routes.worker.test.ts
 */
export async function listPointHistory(
  { users, pointHistory }: { users: UserRepository; pointHistory: PointHistoryRepository },
  {
    userId,
    viewerId,
    page,
    kind,
    evaluationCriterionId,
    firstLedgerEntryId,
  }: {
    userId: string;
    viewerId: string | null;
    page: number;
    kind?: PointHistoryKind;
    evaluationCriterionId?: string;
    firstLedgerEntryId?: string;
  },
): Promise<{
  items: PointHistoryItem[];
  pageInfo: { page: number; pageSize: number; hasNext: boolean };
}> {
  const user = await users.findPointsUser(userId);
  const isOwner = userId === viewerId;
  if (user === null || !canViewProfile(user, viewerId) || !(isOwner || user.isHistoryPublic)) {
    throw new UsecaseError("RESOURCE_NOT_FOUND");
  }
  const rows = await pointHistory.listRows({
    userId,
    isOwner,
    kind,
    evaluationCriterionId,
    firstLedgerEntryId,
    offset: (page - 1) * POINT_HISTORY_PAGE_SIZE,
    limit: POINT_HISTORY_PAGE_SIZE + 1,
  });
  const units = groupHistoryUnits(rows);
  const pageUnits = units.slice(0, POINT_HISTORY_PAGE_SIZE);
  const correctionTargetIds = correctionTargetIdsOf(pageUnits);
  const chains =
    correctionTargetIds.length === 0 ? [] : await pointHistory.listChains(correctionTargetIds);
  return {
    items: pageUnits.map((unit) => describeHistoryUnit(unit, chains, isOwner)),
    pageInfo: {
      page,
      pageSize: POINT_HISTORY_PAGE_SIZE,
      hasNext: units.length > POINT_HISTORY_PAGE_SIZE,
    },
  };
}
