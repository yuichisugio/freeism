import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import {
  removeTargetAdmin,
  type TargetAdminChangeDependencies,
} from "../target-admins/target-admins";
import {
  type EvaluationCriterionManagementDependencies,
  findManagedEvaluationCriterion,
} from "./find-managed-evaluation-criterion";

/**
 * 評価軸の管理者を解除する。
 * 自分の`userId`の指定は本人の退出とし、解除の条件は`removeTargetAdmin`に従う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#delete-apiv1evaluation-criteriaevaluationcriterionidadminsuserid
 * @see ../../http/routes/evaluation-criterion-admin-routes.worker.test.ts
 */
export async function removeEvaluationCriterionAdmin(
  dependencies: EvaluationCriterionManagementDependencies &
    Pick<TargetAdminChangeDependencies, "notifications"> & { logWriter: LogWriter },
  {
    id,
    actorId,
    userId,
    audit,
  }: { id: string; actorId: string; userId: string; audit: AuditContext },
): Promise<void> {
  await runAudited(
    dependencies.logWriter,
    {
      ...audit,
      operation: "removeEvaluationCriterionAdmin",
      resourceType: "EVALUATION_CRITERION",
    },
    async () => {
      const { criterion, access } = await findManagedEvaluationCriterion(dependencies, {
        id,
        actorId,
      });
      await removeTargetAdmin(dependencies, {
        organizationId: criterion.organizationId,
        target: { type: "EVALUATION_CRITERION", id },
        access,
        userId,
      });
    },
  );
}
