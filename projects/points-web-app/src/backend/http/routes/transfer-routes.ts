import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import type { IdempotencyDependencies } from "../../usecases/idempotency/execute-idempotently";
import type { AuditContext, LogWriter } from "../../usecases/ports/log-writer";
import type { TransferRepository } from "../../usecases/ports/transfer-repository";
import { createTransfer } from "../../usecases/transfers/create-transfer";
import { previewTransfer } from "../../usecases/transfers/preview-transfer";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { requestValidator } from "../openapi";
import { positiveAmountSchema } from "../request-schemas";
import { successResponse } from "../success-response";

/**
 * 本人の譲渡の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先と冪等性の依存は作成関数で受け取る。
 */
export interface TransferRouteDependencies {
  createTransferRepository: (env: Env) => TransferRepository;
  createIdempotencyDependencies: (env: Env, logContext: AuditContext) => IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * 確認と確定で共通の本文の項目。
 * 単位の倍数は評価軸の現在の最小単位、宛先の可否は利用者の現在の状態で決まるため、ユースケースで検査する。
 */
const transferEntries = {
  evaluationCriterionId: v.pipe(v.string(), v.nonEmpty()),
  amount: positiveAmountSchema,
  recipientUserId: v.pipe(v.string(), v.nonEmpty()),
};

/**
 * 確認が受け付ける本文。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1metransferspreview
 */
const previewSchema = v.object(transferEntries);

/**
 * 確定が受け付ける本文。
 * 確認と同じ項目に、確認で受け取った`validationHash`を加える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1metransfers
 */
const commitSchema = v.object({
  ...transferEntries,
  validationHash: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
});

/**
 * 本人の譲渡の確認と確定の経路を作る。
 * どちらも本人認証とし、確定だけ`Idempotency-Key`を求める。
 * 退会済みの本人は、共通の前処理が拒否する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント譲渡のapi
 * @see ./transfer-routes.worker.test.ts
 */
export function createTransferRoutes(dependencies: TransferRouteDependencies) {
  return new Hono<V1Env>()
    .query(
      "/me/transfers/preview",
      describeRoute({ operationId: "previewTransfer", summary: "Preview a transfer" }),
      requireScope("points:edit"),
      jsonBody(),
      requestValidator("json", previewSchema, validationHook),
      async (c) => {
        const preview = await previewTransfer(dependencies.createTransferRepository(c.env), {
          senderId: sessionUserOf(c).id,
          request: c.req.valid("json"),
        });
        return successResponse(c, preview);
      },
    )
    .post(
      "/me/transfers",
      describeRoute({ operationId: "createTransfer", summary: "Create a transfer" }),
      requireScope("points:edit"),
      jsonBody(),
      requestValidator("json", commitSchema, validationHook),
      requireIdempotencyKey,
      async (c) => {
        const { validationHash, ...request } = c.req.valid("json");
        const senderId = sessionUserOf(c).id;
        const result = await createTransfer(
          {
            transfers: dependencies.createTransferRepository(c.env),
            idempotency: dependencies.createIdempotencyDependencies(c.env, auditContextOf(c)),
            logWriter: dependencies.logWriter,
            clock: Date.now,
          },
          {
            senderId,
            request,
            validationHash,
            idempotentRequest: {
              scope: {
                owner: { userId: senderId },
                operation: "TRANSFER_COMMIT",
                idempotencyKey: c.var.idempotencyKey,
              },
              requestHash: await hashCanonicalJson(c.req.valid("json")),
              now: Date.now(),
            },
            audit: { environment: c.env.APP_ENV, requestId: c.var.requestId },
          },
        );
        return successResponse(c, result.data, result.status);
      },
    );
}
