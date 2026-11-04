import { EVALUATION_CRITERION_ADMIN_ROLE } from "../../domain/evaluation-criteria/evaluation-criterion";
import { isOperableUser } from "../../domain/users/app-admin";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import {
  type EvaluationCriterionManagementDependencies,
  findManagedEvaluationCriterion,
} from "./find-managed-evaluation-criterion";
import { type AdminView, describeAdmin } from "./get-evaluation-criterion";

/**
 * 評価軸に管理者を追加し、追加した管理者と、新しく追加したかを返す。
 * 追加先は、存在し、Pointsの状態が`ACTIVE`で、ログイン停止中ではない利用者に限り、ほかは`ADMIN_TARGET_UNAVAILABLE`とする。
 * 既に管理者の利用者は、所属を重ねずにその管理者を返す。
 * 標準の`addMember`は既存の所属と人数をフックより先に判定するため、追加先の条件と既存の所属を先に判定する。
 * 管理者が20人に達していれば`ADMIN_LIMIT_REACHED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1evaluation-criteriaevaluationcriterionidadmins
 * @see ../../http/routes/evaluation-criterion-admin-routes.worker.test.ts
 */
export async function addEvaluationCriterionAdmin(
  dependencies: EvaluationCriterionManagementDependencies & { logWriter: LogWriter },
  {
    id,
    actorId,
    userId,
    audit,
  }: { id: string; actorId: string; userId: string; audit: AuditContext },
): Promise<{ admin: AdminView; created: boolean }> {
  const { admins } = dependencies;
  return runAudited(
    dependencies.logWriter,
    { ...audit, operation: "addEvaluationCriterionAdmin", resourceType: "EVALUATION_CRITERION" },
    async () => {
      const { criterion } = await findManagedEvaluationCriterion(dependencies, { id, actorId });
      const candidate = await admins.findCandidate(userId);
      if (candidate === null || !isOperableUser(candidate)) {
        throw new UsecaseError("ADMIN_TARGET_UNAVAILABLE");
      }
      const existing = (await admins.listAdmins(criterion.organizationId)).find(
        (admin) => admin.userId === userId,
      );
      if (existing !== undefined) return { admin: describeAdmin(existing, true), created: false };
      const { addedAt } = await admins.add(
        criterion.organizationId,
        userId,
        EVALUATION_CRITERION_ADMIN_ROLE,
      );
      return {
        admin: {
          hidden: false,
          userId,
          name: candidate.name,
          addedAt: new Date(addedAt).toISOString(),
        },
        created: true,
      };
    },
  );
}
