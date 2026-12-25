import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import {
  type EvaluationCriterionManagementDependencies,
  findManagedEvaluationCriterion,
} from "./find-managed-evaluation-criterion";

/**
 * Points内で参照されていない評価軸を、計算条件のバージョン・管理者所属・Organizationとともに完全削除する。
 * 確定時の再検査で参照が残っていれば`EVALUATION_CRITERION_IN_USE`で拒否する。
 * 削除済みの軸への再送は`RESOURCE_NOT_FOUND`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#delete-apiv1evaluation-criteriaevaluationcriterionid
 * @see ../../http/routes/evaluation-criterion-routes.worker.test.ts
 */
export async function deleteEvaluationCriterion(
  dependencies: EvaluationCriterionManagementDependencies & { logWriter: LogWriter },
  {
    id,
    actorId,
    expectedVersion,
    audit,
  }: { id: string; actorId: string; expectedVersion: number; audit: AuditContext },
): Promise<void> {
  await runAudited(
    dependencies.logWriter,
    { ...audit, operation: "deleteEvaluationCriterion", resourceType: "EVALUATION_CRITERION" },
    async () => {
      const { criterion } = await findManagedEvaluationCriterion(dependencies, { id, actorId });
      if (criterion.version !== expectedVersion) throw new UsecaseError("VERSION_CONFLICT");
      const deletion = await dependencies.criteria.delete(criterion, expectedVersion, Date.now());
      if (deletion === "IN_USE") throw new UsecaseError("EVALUATION_CRITERION_IN_USE");
      if (deletion === "VERSION_CONFLICT") throw new UsecaseError("VERSION_CONFLICT");
    },
  );
}
