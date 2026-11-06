import { type Context, Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import {
  type ClaimPreview,
  claimPreviewBodySchema,
  type ClaimResult,
  claimResultBodySchema,
} from "../../../shared/contracts/claims";
import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import { commitClaim } from "../../usecases/claims/commit-claim";
import type { ClaimPlanningDependencies } from "../../usecases/claims/plan-claim";
import { previewClaim } from "../../usecases/claims/preview-claim";
import type { IdempotencyDependencies } from "../../usecases/idempotency/execute-idempotently";
import type { AccountsConnectionRepository } from "../../usecases/ports/accounts-connection-repository";
import type { AccountsGateway } from "../../usecases/ports/accounts-gateway";
import type { AccountsLinkRepository } from "../../usecases/ports/accounts-link-repository";
import type { ClaimRepository } from "../../usecases/ports/claim-repository";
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
import { successResponse } from "../success-response";

/**
 * 受領の経路が使う実装。
 * D1のbindingとsecretは要求ごとの`env`から得るため、保存先・Accountsとのやり取り・続きの依存は作成関数で受け取る。
 */
export interface ClaimRouteDependencies {
  createAccountsLinkRepository: (env: Env) => AccountsLinkRepository;
  createAccountsConnectionRepository: (env: Env) => AccountsConnectionRepository;
  createAccountsGateway: (env: Env, logContext: AuditContext) => AccountsGateway;
  createClaimRepository: (env: Env) => ClaimRepository;
  createIdempotencyDependencies: (env: Env, logContext: AuditContext) => IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * 確認が受け付ける本文。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meclaimspreview
 */
const previewSchema = v.object({
  accountsLinkId: v.pipe(v.string(), v.nonEmpty()),
});

/**
 * 確定が受け付ける本文。
 * 手動受領では確認で受け取った`validationHash`を加え、自動受領では省く。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1meclaims
 */
const commitSchema = v.object({
  ...previewSchema.entries,
  validationHash: v.optional(v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/))),
});

/**
 * 本人の受領の確認と確定の経路を作る。
 * どちらも本人認証とし、確定だけ`Idempotency-Key`を求める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#受領のapi
 * @see ./claim-routes.worker.test.ts
 */
export function createClaimRoutes(dependencies: ClaimRouteDependencies) {
  const planningOf = <E extends V1Env>(c: Context<E>): ClaimPlanningDependencies => ({
    links: dependencies.createAccountsLinkRepository(c.env),
    connections: dependencies.createAccountsConnectionRepository(c.env),
    gateway: dependencies.createAccountsGateway(c.env, auditContextOf(c)),
    claims: dependencies.createClaimRepository(c.env),
    clock: Date.now,
  });
  return new Hono<V1Env>()
    .query(
      "/me/claims/preview",
      describeRoute({
        operationId: "previewMyClaim",
        summary: "Preview my claim",
        responses: {
          200: jsonResponse(
            "The points to claim and the balances after claiming",
            claimPreviewBodySchema,
          ),
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, account closed, or request origin rejected",
            404: "The Accounts link is not found",
            409: "The Accounts connection is not active",
            ...VALIDATION_PROBLEMS,
            ...ACCOUNTS_DEPENDENCY_PROBLEMS,
          }),
        },
      }),
      requireScope("points:edit"),
      jsonBody(),
      requestValidator("json", previewSchema, validationHook),
      async (c) => {
        const { accountsLinkId } = c.req.valid("json");
        const preview = await previewClaim(planningOf(c), {
          userId: sessionUserOf(c).id,
          accountsLinkId,
        });
        return successResponse<ClaimPreview>(c, preview);
      },
    )
    .post(
      "/me/claims",
      describeRoute({
        operationId: "confirmMyClaim",
        summary: "Confirm my claim",
        responses: {
          201: jsonResponse("The claimed points and the progress", claimResultBodySchema),
          ...problemResponses({
            400: "Malformed request or Idempotency-Key required",
            403: "Insufficient scope, account closed, or request origin rejected",
            404: "The Accounts link is not found",
            409: "Confirmation changed, the Accounts connection is not active, or Idempotency-Key reused",
            ...VALIDATION_PROBLEMS,
            ...ACCOUNTS_DEPENDENCY_PROBLEMS,
          }),
        },
      }),
      requireScope("points:edit"),
      jsonBody(),
      requestValidator("json", commitSchema, validationHook),
      requireIdempotencyKey,
      async (c) => {
        const body = c.req.valid("json");
        const userId = sessionUserOf(c).id;
        const { status, data } = await commitClaim(
          {
            ...planningOf(c),
            idempotency: dependencies.createIdempotencyDependencies(c.env, auditContextOf(c)),
            logWriter: dependencies.logWriter,
          },
          {
            userId,
            accountsLinkId: body.accountsLinkId,
            validationHash: body.validationHash ?? null,
            request: {
              scope: {
                owner: { userId },
                operation: "CLAIM_COMMIT",
                idempotencyKey: c.var.idempotencyKey,
              },
              requestHash: await hashCanonicalJson(body),
              now: Date.now(),
            },
            audit: { environment: c.env.APP_ENV, requestId: c.var.requestId },
          },
        );
        return successResponse<ClaimResult>(c, data, status);
      },
    );
}
