import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import * as v from "valibot";

import {
  type TransferPreview,
  transferPreviewBodySchema,
  type TransferResult,
  transferResultBodySchema,
} from "../../../shared/contracts/transfer";
import {
  transferCommitRequestSchema,
  transferPreviewRequestSchema,
} from "../../../shared/schemas/transfer";
import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import { parseAmount } from "../../domain/money/amount";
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
import { problemResponses, requestValidator } from "../openapi";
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
 * 確認が受け付ける本文。
 * 形と制約は画面と共通の定義とし、金額を十進数へ変える。
 * 単位の倍数は評価軸の現在の最小単位、宛先の可否は利用者の現在の状態で決まるため、ユースケースで検査する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1metransferspreview
 */
const previewSchema = v.pipe(
  transferPreviewRequestSchema,
  v.transform(({ amount, ...request }) => ({ ...request, amount: parseAmount(amount) })),
);

/**
 * 確定が受け付ける本文。
 * 確認と同じ項目に、確認で受け取った`validationHash`を加える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1metransfers
 */
const commitSchema = v.pipe(
  transferCommitRequestSchema,
  v.transform(({ amount, ...body }) => ({ ...body, amount: parseAmount(amount) })),
);

/**
 * 確認の成功の応答。
 */
const previewResponse = {
  description: "The transfer to confirm",
  content: { "application/json": { schema: resolver(transferPreviewBodySchema) } },
};

/**
 * 確定の成功の応答。
 */
const commitResponse = {
  description: "The committed transfer",
  content: { "application/json": { schema: resolver(transferResultBodySchema) } },
};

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
      describeRoute({
        operationId: "previewTransfer",
        summary: "Preview a transfer",
        responses: {
          200: previewResponse,
          ...problemResponses({
            400: "Malformed request",
            401: "Authentication required or invalid access token",
            403: "Insufficient scope, account closed, or request origin rejected",
            409: "Transfer disabled or insufficient balance",
            413: "Request body too large",
            415: "Content type unsupported",
            422: "Validation failed",
            429: "Rate limited",
          }),
        },
      }),
      requireScope("points:edit"),
      jsonBody(),
      requestValidator("json", previewSchema, validationHook),
      async (c) => {
        const preview = await previewTransfer(dependencies.createTransferRepository(c.env), {
          senderId: sessionUserOf(c).id,
          request: c.req.valid("json"),
        });
        return successResponse<TransferPreview>(c, preview);
      },
    )
    .post(
      "/me/transfers",
      describeRoute({
        operationId: "createTransfer",
        summary: "Create a transfer",
        responses: {
          201: commitResponse,
          ...problemResponses({
            400: "Malformed request or Idempotency-Key required",
            401: "Authentication required or invalid access token",
            403: "Insufficient scope, account closed, or request origin rejected",
            409: "Confirmation changed, transfer disabled, insufficient balance, or Idempotency-Key reused",
            413: "Request body too large",
            415: "Content type unsupported",
            422: "Validation failed",
            429: "Rate limited",
          }),
        },
      }),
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
        return successResponse<TransferResult>(c, result.data, result.status);
      },
    );
}
