import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import * as v from "valibot";

import { extendedProblemDetailsSchema } from "../../../shared/contracts/problem-details";
import { successBodySchema } from "../../../shared/contracts/success-body";
import { idSchema } from "../../../shared/schemas/common";
import type { SettlementWinner } from "../../domain/settlements/settlement";
import type { BatchedDpopReplayStore } from "../../infrastructure/auth/batched-dpop-replay-store";
import type { IdempotencyDependencies } from "../../usecases/idempotency/execute-idempotently";
import type { AuditContext, LogWriter } from "../../usecases/ports/log-writer";
import type { SettlementRepository } from "../../usecases/ports/settlement-repository";
import { debitPointSettlement } from "../../usecases/settlements/debit-point-settlement";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { reserveWinnerProofs, verifyWinnerTokens } from "../auth/settlement-winner-tokens";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { rateLimitClient } from "../middleware/rate-limit-middleware";
import { NO_SECURITY, problemResponses, requestValidator, VALIDATION_PROBLEMS } from "../openapi";
import { ProblemError } from "../problem-details";
import { amountSchema } from "../request-schemas";
import { successResponse } from "../success-response";

/**
 * 一括精算の経路。
 * 共通の本人認証・回数制限・要求元の検査から外す条件にも使う。
 */
export const SETTLEMENT_DEBITS_PATH = "/api/v1/settlement-debits";

/**
 * 一括精算のUTF-8のJSON本文全体の上限（1MiB）。
 * 落札者の人数の上限は置かず、この上限で抑える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#httpメソッドと入力
 */
const SETTLEMENT_BODY_MAX_BYTES = 1_048_576;

/**
 * 一括精算の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先・proofの予約先・冪等性の依存は作成関数で受け取る。
 */
export interface SettlementRouteDependencies {
  createSettlementRepository: (env: Env) => SettlementRepository;
  createDpopReplayStore: (env: Env) => BatchedDpopReplayStore;
  createIdempotencyDependencies: (env: Env, logContext: AuditContext) => IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * 明細の1件。
 * 必要額は共通の書式と桁数の、0以上の金額とする。
 * 現在の最小単位の倍数かは見ない。
 */
const componentSchema = v.object({
  evaluationCriterionId: idSchema,
  requiredAmount: v.pipe(
    amountSchema,
    v.check((amount) => !amount.isNegative()),
  ),
});

/**
 * 落札者の1人分。
 * 明細は1件以上とし、同じ評価軸を重ねて指定した2件目以降の明細を入力エラーの項目とする。
 */
const winnerSchema = v.object({
  accessToken: v.pipe(v.string(), v.nonEmpty()),
  dpopProof: v.pipe(v.string(), v.nonEmpty()),
  components: v.pipe(
    v.array(componentSchema),
    v.minLength(1),
    v.checkItems(
      (component, index, components) =>
        components.findIndex(
          (other) => other.evaluationCriterionId === component.evaluationCriterionId,
        ) === index,
    ),
  ),
});

/**
 * 一括精算が受け付ける本文。
 * 落札者は1人以上とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1settlement-debits
 */
const settlementSchema = v.object({ winners: v.pipe(v.array(winnerSchema), v.minLength(1)) });

/**
 * 一括精算の結果。
 * `status`は、引き落としを確定したことを表す`DEBITED`だけとする。
 */
const settlementDebitSchema = v.object({
  status: v.literal("DEBITED"),
  debitedAt: v.pipe(v.string(), v.isoTimestamp()),
});

/**
 * 一括精算の成功の本文。
 */
const settlementResponseSchema = successBodySchema(settlementDebitSchema);

/**
 * 一括精算の失敗の本文。
 * 落札者ごとに拒否した場合は、拒否した落札者の位置と理由を`rejectedWinners`へ入れる。
 */
const settlementProblemSchema = extendedProblemDetailsSchema("SettlementProblemDetails", {
  rejectedWinners: v.optional(
    v.array(
      v.object({
        index: v.pipe(v.number(), v.integer()),
        reason: v.picklist(["AUTHORIZATION_UNAVAILABLE", "INSUFFICIENT_BALANCE"]),
      }),
    ),
  ),
});

/**
 * 一括精算の経路を作る。
 * 本人認証は共通の前処理でなく、本文の各落札者のAccess TokenとDPoP proofで行う。
 * 検証は、本文、`Idempotency-Key`、全落札者のTokenとproof、Tokenのクライアントの一致、呼び出し元のClient IDの回数制限、proofの予約の順とし、そのあとに冪等に確定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#落札精算の引き落とし
 * @see ./settlement-routes.worker.test.ts
 */
export function createSettlementRoutes(dependencies: SettlementRouteDependencies) {
  return new Hono<V1Env>().post(
    "/settlement-debits",
    describeRoute({
      operationId: "debitPointSettlement",
      summary: "Debit points for settled auctions",
      description:
        "Authenticated by the DPoP-bound access token with the points:edit scope and the DPoP proof of each winner in the body, not by the Authorization header or a cookie.",
      security: NO_SECURITY,
      responses: {
        200: {
          description: "Debited the points of all winners",
          content: { "application/json": { schema: resolver(settlementResponseSchema) } },
        },
        ...problemResponses({
          400: "Malformed request or missing Idempotency-Key",
          403: "Access tokens of different clients",
          404: "Evaluation criterion not found",
          ...VALIDATION_PROBLEMS,
          429: "Rate limited for the client",
        }),
        ...problemResponses(
          { 409: "Authorization unavailable, insufficient balance, or other conflicts" },
          settlementProblemSchema,
        ),
      },
    }),
    jsonBody(SETTLEMENT_BODY_MAX_BYTES),
    requestValidator("json", settlementSchema, validationHook),
    requireIdempotencyKey,
    async (c) => {
      const { winners } = c.req.valid("json");
      const replayStore = dependencies.createDpopReplayStore(c.env);
      const tokens = await verifyWinnerTokens(c.env, c.req.url, winners, replayStore);
      const clientId = tokens[0]!.clientId;
      if (tokens.some((token) => token.clientId !== clientId)) {
        throw new ProblemError("ACCESS_TOKEN_CLIENT_MISMATCH");
      }
      await rateLimitClient(c, clientId);
      await reserveWinnerProofs(replayStore);
      const result = await debitPointSettlement(
        {
          settlements: dependencies.createSettlementRepository(c.env),
          idempotency: dependencies.createIdempotencyDependencies(c.env, auditContextOf(c)),
          logWriter: dependencies.logWriter,
          clock: Date.now,
        },
        {
          clientId,
          winners: winners.map(({ components }, index): SettlementWinner => ({
            userId: tokens[index]!.userId,
            components,
          })),
          idempotencyKey: c.var.idempotencyKey,
          audit: auditContextOf(c),
        },
      );
      return successResponse<v.InferOutput<typeof settlementDebitSchema>>(
        c,
        result.data,
        result.status,
      );
    },
  );
}
