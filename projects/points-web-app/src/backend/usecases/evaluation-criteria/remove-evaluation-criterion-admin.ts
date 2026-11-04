import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import {
  type EvaluationCriterionManagementDependencies,
  findManagedEvaluationCriterion,
} from "./find-managed-evaluation-criterion";

/**
 * 評価軸の管理者を解除する。
 * 自分の`userId`の指定は本人の退出とし、最後の管理者の解除・退出も拒否しない。
 * 指定した利用者がその軸の管理者でなければ`RESOURCE_NOT_FOUND`とする。
 * 標準の`removeMember`は対象のOrganizationに所属する操作者だけが使えるため、所属していない`appAdmin`は所属の行を直接削除する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#delete-apiv1evaluation-criteriaevaluationcriterionidadminsuserid
 * @see ../../http/routes/evaluation-criterion-admin-routes.worker.test.ts
 */
export async function removeEvaluationCriterionAdmin(
  dependencies: EvaluationCriterionManagementDependencies & { logWriter: LogWriter },
  {
    id,
    actorId,
    userId,
    audit,
  }: { id: string; actorId: string; userId: string; audit: AuditContext },
): Promise<void> {
  const { admins } = dependencies;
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
      const target = (await admins.listAdmins(criterion.organizationId)).find(
        (admin) => admin.userId === userId,
      );
      if (target === undefined) throw new UsecaseError("RESOURCE_NOT_FOUND");
      if (access.isAdmin) await admins.removeAsMember(criterion.organizationId, target.memberId);
      else await admins.delete(target.memberId);
    },
  );
}
