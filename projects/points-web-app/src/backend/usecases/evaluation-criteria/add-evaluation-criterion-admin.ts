import { EVALUATION_CRITERION_ADMIN_ROLE } from "../../domain/evaluation-criteria/evaluation-criterion";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import {
  addTargetAdmin,
  type AdminView,
  type TargetAdminChangeDependencies,
} from "../target-admins/target-admins";
import {
  type EvaluationCriterionManagementDependencies,
  findManagedEvaluationCriterion,
} from "./find-managed-evaluation-criterion";

/**
 * 評価軸に管理者を追加し、追加した管理者と、新しく追加したかを返す。
 * 追加の条件と判定の順は、`addTargetAdmin`に従う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1evaluation-criteriaevaluationcriterionidadmins
 * @see ../../http/routes/evaluation-criterion-admin-routes.worker.test.ts
 */
export async function addEvaluationCriterionAdmin(
  dependencies: EvaluationCriterionManagementDependencies &
    Pick<TargetAdminChangeDependencies, "notifications"> & { logWriter: LogWriter },
  {
    id,
    actorId,
    userId,
    audit,
  }: { id: string; actorId: string; userId: string; audit: AuditContext },
): Promise<{ admin: AdminView; created: boolean }> {
  return runAudited(
    dependencies.logWriter,
    { ...audit, operation: "addEvaluationCriterionAdmin", resourceType: "EVALUATION_CRITERION" },
    async () => {
      const { criterion } = await findManagedEvaluationCriterion(dependencies, { id, actorId });
      return addTargetAdmin(dependencies, {
        organizationId: criterion.organizationId,
        target: { type: "EVALUATION_CRITERION", id },
        userId,
        role: EVALUATION_CRITERION_ADMIN_ROLE,
      });
    },
  );
}
