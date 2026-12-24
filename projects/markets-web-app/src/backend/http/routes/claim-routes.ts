import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import {
  type Claim,
  claimSchema,
  issueClaimRequestSchema,
  type IssuedClaim,
  issuedClaimSchema,
  verifyClaimRequestSchema,
} from "../../../shared/contracts/claims.ts";
import { emptyRequestSchema } from "../../../shared/contracts/requests.ts";
import { dataResponseSchema } from "../../../shared/contracts/responses.ts";
import { getClaim } from "../../usecases/get-claim.ts";
import { issueClaim } from "../../usecases/issue-claim.ts";
import { verifyClaim } from "../../usecases/verify-claim.ts";
import type { AppEnv } from "../app-env.ts";
import { requireCookieSession } from "../auth/viewer-middleware.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { successResponse } from "../responses.ts";

/**
 * 外部EC向けの落札証明の、発行・検証・詳細のAPI。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#トークンによる検証
 */
export const claimRoutes = new Hono<AppEnv>()
  .post(
    "/claims",
    describeRoute({
      operationId: "issueClaim",
      summary: "Issue a claim token for the user's own win",
      responses: {
        ...documentSuccess(
          201,
          "The new claim token. The previous token for the same win no longer works.",
          dataResponseSchema(issuedClaimSchema),
        ),
        ...documentProblems("RESOURCE_NOT_FOUND", "VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", issueClaimRequestSchema),
    async (c) =>
      successResponse<IssuedClaim>(
        c,
        await issueClaim(c.var.dependencies, {
          settlementId: c.req.valid("json").settlementId,
          viewerUserId: c.var.viewer.userId,
        }),
        201,
      ),
  )
  // `verifications`を`claimId`として受け取らないように、先に登録する。
  .query(
    "/claims/verifications",
    describeRoute({
      operationId: "verifyClaim",
      summary: "Verify a claim token",
      responses: {
        ...documentSuccess(200, "The win the token proves.", dataResponseSchema(claimSchema)),
        ...documentProblems("RESOURCE_NOT_FOUND", "VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", verifyClaimRequestSchema),
    async (c) =>
      successResponse<Claim>(
        c,
        toClaim(
          await verifyClaim(c.var.dependencies, {
            token: c.req.valid("json").token,
            viewerUserId: c.var.viewer.userId,
          }),
        ),
      ),
  )
  .query(
    "/claims/:claimId",
    describeRoute({
      operationId: "getClaim",
      summary: "Get a claim",
      responses: {
        ...documentSuccess(200, "The win the claim proves.", dataResponseSchema(claimSchema)),
        ...documentProblems("RESOURCE_NOT_FOUND", "VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", emptyRequestSchema),
    async (c) =>
      successResponse<Claim>(
        c,
        toClaim(
          await getClaim(c.var.dependencies, {
            claimId: c.req.param("claimId"),
            viewerUserId: c.var.viewer.userId,
          }),
        ),
      ),
  );

// --------------------------------------------------

function toClaim({ debitedAt, ...claim }: Awaited<ReturnType<typeof getClaim>>): Claim {
  return { ...claim, debitedAt: debitedAt.toISOString() };
}
