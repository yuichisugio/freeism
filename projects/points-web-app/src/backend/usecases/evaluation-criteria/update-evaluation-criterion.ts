import {
  changesCalculation,
  type EvaluationCriterion,
  type EvaluationCriterionSettings,
} from "../../domain/evaluation-criteria/evaluation-criterion";
import { nextEffectiveAt } from "../../domain/versioning/effective-version";
import type { EvaluationCriterionUpdate } from "../ports/evaluation-criterion-repository";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import type { EvaluationCriterionRevision } from "./create-evaluation-criterion";
import {
  type EvaluationCriterionManagementDependencies,
  findManagedEvaluationCriterion,
} from "./find-managed-evaluation-criterion";

/**
 * 評価軸の設定を、指定した項目だけ置き換える。
 * 利用停止・再開は`status`、公開範囲は`isPublic`の変更とする。
 * 計算条件（分配方式・最小単位・利用状態）が変わる場合は新しいバージョンを足し、利用状態が変わる場合は停止・再開した人と日時を保存する。
 * 成功した更新は、変更のない値の指定でも`version`を1増やす。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1evaluation-criteriaevaluationcriterionid
 * @see ../../http/routes/evaluation-criterion-routes.worker.test.ts
 */
export async function updateEvaluationCriterion(
  dependencies: EvaluationCriterionManagementDependencies & { logWriter: LogWriter },
  {
    id,
    actorId,
    expectedVersion,
    patch,
    audit,
  }: {
    id: string;
    actorId: string;
    expectedVersion: number;
    patch: Partial<EvaluationCriterionSettings>;
    audit: AuditContext;
  },
): Promise<EvaluationCriterionRevision> {
  const { revision } = await runAudited(
    dependencies.logWriter,
    { ...audit, operation: "updateEvaluationCriterion", resourceType: "EVALUATION_CRITERION" },
    async () => {
      const { criterion } = await findManagedEvaluationCriterion(dependencies, { id, actorId });
      if (criterion.version !== expectedVersion) throw new UsecaseError("VERSION_CONFLICT");
      const update = evaluationCriterionUpdateOf(criterion, patch, {
        expectedVersion,
        actorId,
        now: Date.now(),
      });
      const saved = await dependencies.criteria.update(update);
      if (!saved) throw new UsecaseError("VERSION_CONFLICT");
      return {
        revision: { id, version: expectedVersion + 1 },
        statusChange: update.statusChanged
          ? { previousStatus: criterion.status, nextStatus: update.settings.status }
          : {},
      };
    },
    ({ statusChange }) => statusChange,
  );
  return revision;
}

// --------------------------------------------------

/**
 * 更新前の評価軸と指定した項目から、保存する更新を作る。
 * 計算条件（分配方式・最小単位・利用状態）が変わる場合だけ、新しいバージョンの適用開始時刻を決める。
 * CSVのまとめての更新も同じ作り方を使う。
 */
export function evaluationCriterionUpdateOf(
  criterion: EvaluationCriterion,
  patch: Partial<EvaluationCriterionSettings>,
  {
    expectedVersion,
    actorId,
    now,
  }: Pick<EvaluationCriterionUpdate, "expectedVersion" | "actorId" | "now">,
): EvaluationCriterionUpdate {
  const settings = { ...criterion, ...patch };
  return {
    id: criterion.id,
    expectedVersion,
    settings,
    actorId,
    now,
    statusChanged: settings.status !== criterion.status,
    nextVersionEffectiveAt: changesCalculation(criterion, settings)
      ? nextEffectiveAt(now, criterion.latestEffectiveAt)
      : null,
  };
}
