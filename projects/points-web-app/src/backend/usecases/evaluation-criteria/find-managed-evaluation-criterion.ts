import type { EvaluationCriterion } from "../../domain/evaluation-criteria/evaluation-criterion";
import type { EvaluationCriterionRepository } from "../ports/evaluation-criterion-repository";
import type { TargetAccess, TargetAdminRepository } from "../ports/target-admin-repository";
import { UsecaseError } from "../usecase-error";

/**
 * 評価軸の管理操作が使う保存先。
 */
export interface EvaluationCriterionManagementDependencies {
  criteria: EvaluationCriterionRepository;
  admins: TargetAdminRepository;
}

/**
 * 操作者がその評価軸を管理できるか（対象の管理者か`appAdmin`か）を判定する。
 */
export function canManage(access: TargetAccess): boolean {
  return access.isAdmin || access.isAppAdmin;
}

/**
 * 操作者が管理する評価軸と、操作者の管理権限を返す。
 * 存在しない軸は`RESOURCE_NOT_FOUND`とする。
 * 管理できない操作者には、非公開の軸なら`RESOURCE_NOT_FOUND`、公開の軸なら`PERMISSION_DENIED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除のapi
 */
export async function findManagedEvaluationCriterion(
  { criteria, admins }: EvaluationCriterionManagementDependencies,
  { id, actorId }: { id: string; actorId: string },
): Promise<{ criterion: EvaluationCriterion; access: TargetAccess }> {
  const criterion = await criteria.find(id);
  if (criterion === null) throw new UsecaseError("RESOURCE_NOT_FOUND");
  const access = await admins.findAccess(criterion.organizationId, actorId);
  if (!canManage(access)) {
    throw new UsecaseError(criterion.isPublic ? "PERMISSION_DENIED" : "RESOURCE_NOT_FOUND");
  }
  return { criterion, access };
}
