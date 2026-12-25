import { type Context, Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import {
  type DirectEvaluationPreview,
  directEvaluationPreviewBodySchema,
  type DirectEvaluationResult,
  directEvaluationResultBodySchema,
} from "../../../shared/contracts/direct-evaluation";
import { recipientInputSchema } from "../../../shared/contracts/recipient";
import { DOCUMENTED_INPUT } from "../../../shared/schemas/common";
import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import {
  DIRECT_EVALUATION_ENTRY_LIMIT,
  DIRECT_EVALUATION_MEMO_MAX_LENGTH,
  isEvaluationAt,
} from "../../domain/direct-evaluations/direct-evaluation";
import { parseRecipientInput } from "../../domain/recipients/parse-recipient-input";
import { createDirectEvaluations } from "../../usecases/direct-evaluations/create-direct-evaluations";
import type { DirectEvaluationPlanningDependencies } from "../../usecases/direct-evaluations/plan-direct-evaluations";
import { previewDirectEvaluations } from "../../usecases/direct-evaluations/preview-direct-evaluations";
import type { IdempotencyDependencies } from "../../usecases/idempotency/execute-idempotently";
import type { AccountsConnectionRepository } from "../../usecases/ports/accounts-connection-repository";
import type { AccountsGateway } from "../../usecases/ports/accounts-gateway";
import type { DirectEvaluationRepository } from "../../usecases/ports/direct-evaluation-repository";
import type { MonthlyEvaluationSettingRepository } from "../../usecases/ports/monthly-evaluation-setting-repository";
import type { EvaluationCriterionRepository } from "../../usecases/ports/evaluation-criterion-repository";
import type { AuditContext, LogWriter } from "../../usecases/ports/log-writer";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import {
  ACCOUNTS_DEPENDENCY_PROBLEMS,
  jsonResponse,
  problemResponses,
  requestValidator,
  VALIDATION_PROBLEMS,
} from "../openapi";
import { amountSchema } from "../request-schemas";
import { successResponse } from "../success-response";

/**
 * 直接評価の経路が使う実装。
 * D1のbindingとsecretは要求ごとの`env`から得るため、保存先・Accountsとのやり取り・続きの依存は作成関数で受け取る。
 */
export interface DirectEvaluationRouteDependencies {
  createEvaluationCriterionRepository: (env: Env) => EvaluationCriterionRepository;
  createAccountsConnectionRepository: (env: Env) => AccountsConnectionRepository;
  createAccountsGateway: (env: Env, logContext: AuditContext) => AccountsGateway;
  createDirectEvaluationRepository: (env: Env) => DirectEvaluationRepository;
  createMonthlyEvaluationSettingRepository: (env: Env) => MonthlyEvaluationSettingRepository;
  createIdempotencyDependencies: (env: Env, logContext: AuditContext) => IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * 直接評価の2経路の本文全体の上限（1MiB）。
 * 100件×5URL×512文字の宛先を1回で送れる大きさとする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvの要求形式と容量上限
 */
const DIRECT_EVALUATION_BODY_MAX_BYTES = 1_048_576;

/**
 * 宛先。
 * 4種類のどれか1つを選び、誤りは宛先の中の項目のパスと業務のコードで返す。
 * OpenAPIの文書には、4種類の宛先の入力の定義を出す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#宛先の指定
 */
const recipientSchema = v.pipe(
  v.unknown(),
  v.metadata({ [DOCUMENTED_INPUT]: recipientInputSchema }),
  v.rawTransform(({ dataset, addIssue, NEVER }) => {
    const parsed = parseRecipientInput(dataset.value);
    if (parsed.ok) return parsed.recipient;
    for (const { path, code } of parsed.issues) {
      const [first, ...rest] = pathItemsOf(dataset.value, path);
      addIssue({ message: code, ...(first === undefined ? {} : { path: [first, ...rest] }) });
    }
    return NEVER;
  }),
);

/**
 * 評価の1件。
 * 額は符号付きで0も受け付け、メモはNFCへ正規化してから200文字以下を検査する。
 */
const entrySchema = v.object({
  recipient: recipientSchema,
  amount: amountSchema,
  evaluationAt: v.pipe(v.string(), v.check(isEvaluationAt)),
  memo: v.optional(
    v.pipe(v.string(), v.normalize("NFC"), v.maxCodePoints(DIRECT_EVALUATION_MEMO_MAX_LENGTH)),
  ),
});

/**
 * 確認が受け付ける本文。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1direct-evaluationspreview
 */
const previewSchema = v.object({
  evaluationCriterionId: v.pipe(v.string(), v.nonEmpty()),
  entries: v.pipe(v.array(entrySchema), v.minLength(1), v.maxLength(DIRECT_EVALUATION_ENTRY_LIMIT)),
});

/**
 * 登録が受け付ける本文。
 * 確認と同じ項目に、確認で受け取った`validationHash`を加える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1direct-evaluations
 */
const commitSchema = v.object({
  ...previewSchema.entries,
  validationHash: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
});

/**
 * 直接評価の確認と登録の経路を作る。
 * どちらも対象軸の管理者か`appAdmin`の本人認証とし、登録だけ`Idempotency-Key`を求める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価のapi
 * @see ./direct-evaluation-routes.worker.test.ts
 */
export function createDirectEvaluationRoutes(dependencies: DirectEvaluationRouteDependencies) {
  const planningOf = <E extends V1Env>(c: Context<E>): DirectEvaluationPlanningDependencies => ({
    criteria: dependencies.createEvaluationCriterionRepository(c.env),
    connections: dependencies.createAccountsConnectionRepository(c.env),
    gateway: dependencies.createAccountsGateway(c.env, auditContextOf(c)),
    directEvaluations: dependencies.createDirectEvaluationRepository(c.env),
    monthlySettings: dependencies.createMonthlyEvaluationSettingRepository(c.env),
    clock: Date.now,
  });
  return new Hono<V1Env>()
    .query(
      "/direct-evaluations/preview",
      describeRoute({
        operationId: "previewDirectEvaluation",
        summary: "Preview a direct evaluation",
        responses: {
          200: jsonResponse(
            "The matched recipients and evaluations to confirm",
            directEvaluationPreviewBodySchema,
          ),
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The evaluation criterion does not exist",
            409: "The evaluation criterion is inactive, or the month uses substitution evaluation",
            ...VALIDATION_PROBLEMS,
            ...ACCOUNTS_DEPENDENCY_PROBLEMS,
          }),
        },
      }),
      requireScope("points:admin"),
      jsonBody(DIRECT_EVALUATION_BODY_MAX_BYTES),
      requestValidator("json", previewSchema, validationHook),
      async (c) => {
        const { evaluationCriterionId, entries } = c.req.valid("json");
        const preview = await previewDirectEvaluations(planningOf(c), {
          actorId: sessionUserOf(c).id,
          evaluationCriterionId,
          entries,
        });
        return successResponse<DirectEvaluationPreview>(c, preview);
      },
    )
    .post(
      "/direct-evaluations",
      describeRoute({
        operationId: "createDirectEvaluation",
        summary: "Create a direct evaluation",
        responses: {
          201: jsonResponse(
            "The created evaluations and the progress",
            directEvaluationResultBodySchema,
          ),
          ...problemResponses({
            400: "Malformed request or Idempotency-Key required",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The evaluation criterion does not exist",
            409: "Confirmation changed, the evaluation criterion is inactive, the month uses substitution evaluation, or Idempotency-Key reused",
            ...VALIDATION_PROBLEMS,
            ...ACCOUNTS_DEPENDENCY_PROBLEMS,
          }),
        },
      }),
      requireScope("points:admin"),
      jsonBody(DIRECT_EVALUATION_BODY_MAX_BYTES),
      requestValidator("json", commitSchema, validationHook),
      requireIdempotencyKey,
      async (c) => {
        const body = c.req.valid("json");
        const actorId = sessionUserOf(c).id;
        const result = await createDirectEvaluations(
          {
            ...planningOf(c),
            directEvaluations: dependencies.createDirectEvaluationRepository(c.env),
            idempotency: dependencies.createIdempotencyDependencies(c.env, auditContextOf(c)),
            logWriter: dependencies.logWriter,
          },
          {
            actorId,
            evaluationCriterionId: body.evaluationCriterionId,
            entries: body.entries,
            validationHash: body.validationHash,
            request: {
              scope: {
                owner: { userId: actorId },
                operation: "DIRECT_EVALUATION_COMMIT",
                idempotencyKey: c.var.idempotencyKey,
              },
              requestHash: await hashCanonicalJson(body),
              now: Date.now(),
            },
            audit: { environment: c.env.APP_ENV, requestId: c.var.requestId },
          },
        );
        return successResponse<DirectEvaluationResult>(c, result.data, result.status);
      },
    );
}

// --------------------------------------------------

/**
 * 宛先の中の項目の位置を、Valibotの問題のパスにする。
 * 入れ子の宛先の問題には、オブジェクトと配列のスキーマが`entries.N.recipient`までのパスを前に付ける。
 */
function pathItemsOf(root: unknown, path: readonly (string | number)[]): v.IssuePathItem[] {
  const items: v.IssuePathItem[] = [];
  let current = root;
  for (const key of path) {
    const value = (current as Record<string | number, unknown>)[key];
    items.push(
      typeof key === "number"
        ? { type: "array", origin: "value", input: current as unknown[], key, value }
        : {
            type: "object",
            origin: "value",
            input: current as Record<string, unknown>,
            key,
            value,
          },
    );
    current = value;
  }
  return items;
}
