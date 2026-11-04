import { nanoid } from "nanoid";

import {
  DEFAULT_EVALUATION_CRITERION_SETTINGS,
  type EvaluationCriterionSettings,
} from "../../domain/evaluation-criteria/evaluation-criterion";
import { createIdempotencyResult } from "../../domain/idempotency/idempotency-result";
import { executeIdempotently, type IdempotentRequest } from "../idempotency/execute-idempotently";
import type { EvaluationCriterionRepository } from "../ports/evaluation-criterion-repository";
import type { IdempotencyResultRepository } from "../ports/idempotency-result-repository";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";

/**
 * 作成で指定する評価軸の設定。
 * 名前と説明を必須とし、省いた項目には初期値を使う。
 */
export type EvaluationCriterionDraft = Pick<EvaluationCriterionSettings, "name" | "description"> &
  Partial<EvaluationCriterionSettings>;

/**
 * 作成・更新した評価軸のIDと`version`。
 */
export interface EvaluationCriterionRevision {
  id: string;
  version: number;
}

/**
 * 評価軸を作成し、作成者をその軸の管理者にする。
 * 同じ`Idempotency-Key`の再送には、保存した結果を返し、監査ログを重ねて記録しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1evaluation-criteria
 * @see ../../http/routes/evaluation-criterion-routes.worker.test.ts
 */
export async function createEvaluationCriterion(
  {
    criteria,
    idempotencyResults,
    logWriter,
  }: {
    criteria: EvaluationCriterionRepository;
    idempotencyResults: IdempotencyResultRepository;
    logWriter: LogWriter;
  },
  {
    actorId,
    draft,
    request,
    audit,
  }: {
    actorId: string;
    draft: EvaluationCriterionDraft;
    request: IdempotentRequest;
    audit: AuditContext;
  },
) {
  return executeIdempotently(idempotencyResults, request, () =>
    runAudited(
      logWriter,
      { ...audit, operation: "createEvaluationCriterion", resourceType: "EVALUATION_CRITERION" },
      async () => {
        const id = nanoid();
        const result = createIdempotencyResult<EvaluationCriterionRevision>({
          scope: request.scope,
          requestHash: request.requestHash,
          status: 201,
          resultId: id,
          data: { id, version: 1 },
          committedAt: request.now,
          completed: true,
          followUpPending: false,
        });
        await criteria.create(
          {
            id,
            settings: { ...DEFAULT_EVALUATION_CRITERION_SETTINGS, ...draft },
            actorId,
            now: request.now,
          },
          result,
        );
        return result;
      },
    ),
  );
}
