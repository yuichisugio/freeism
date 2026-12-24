import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { emptyRequestSchema, pageRequestSchema } from "../../../shared/contracts/requests.ts";
import { dataResponseSchema, pageResponseSchema } from "../../../shared/contracts/responses.ts";
import {
  type ReceivedReview,
  receivedReviewSchema,
  updateUserRequestSchema,
  type UserProfile,
  userProfileSchema,
} from "../../../shared/contracts/users.ts";
import { getUser } from "../../usecases/get-user.ts";
import { listReviews } from "../../usecases/list-reviews.ts";
import { updateUser } from "../../usecases/update-user.ts";
import type { AppEnv } from "../app-env.ts";
import { requireCookieSession } from "../auth/viewer-middleware.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { pageResponse, successResponse } from "../responses.ts";

/**
 * 公開プロフィールと受けた評価の取得と、本人による編集のAPI。
 * 取得は、ログインしていなくてもできる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#プロフィールのapi
 */
export const userRoutes = new Hono<AppEnv>()
  .query(
    "/users/:userId",
    describeRoute({
      operationId: "getUser",
      summary: "Get a public profile",
      responses: {
        ...documentSuccess(200, "The public profile.", dataResponseSchema(userProfileSchema)),
        ...documentProblems("RESOURCE_NOT_FOUND", "VALIDATION_FAILED"),
      },
    }),
    jsonBody(),
    requestValidator("json", emptyRequestSchema),
    async (c) =>
      successResponse<UserProfile>(c, await getUser(c.var.dependencies, c.req.param("userId"))),
  )
  .query(
    "/users/:userId/reviews",
    describeRoute({
      operationId: "listReviews",
      summary: "List the reviews a user received",
      responses: {
        ...documentSuccess(
          200,
          "A page of the reviews received as a seller or a winner, most recently updated first.",
          pageResponseSchema(receivedReviewSchema),
        ),
        ...documentProblems("RESOURCE_NOT_FOUND", "VALIDATION_FAILED"),
      },
    }),
    jsonBody(),
    requestValidator("json", pageRequestSchema),
    async (c) => {
      const { items, ...page } = await listReviews(c.var.dependencies, {
        userId: c.req.param("userId"),
        ...c.req.valid("json"),
      });
      return pageResponse<ReceivedReview>(c, {
        ...page,
        items: items.map((review) => ({ ...review, updatedAt: review.updatedAt.toISOString() })),
      });
    },
  )
  .patch(
    "/users/:userId",
    describeRoute({
      operationId: "updateUser",
      summary: "Update the user's own public profile",
      responses: {
        ...documentSuccess(
          200,
          "The public profile after the update.",
          dataResponseSchema(userProfileSchema),
        ),
        ...documentProblems("PERMISSION_DENIED", "VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", updateUserRequestSchema),
    async (c) =>
      successResponse<UserProfile>(
        c,
        await updateUser(c.var.dependencies, {
          viewerUserId: c.var.viewer.userId,
          userId: c.req.param("userId"),
          changes: c.req.valid("json"),
        }),
      ),
  );
