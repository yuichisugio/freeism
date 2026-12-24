import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import {
  type Announcement,
  type AnnouncementPreview,
  announcementPreviewSchema,
  announcementRequestSchema,
  announcementSchema,
  type SentAnnouncement,
  sentAnnouncementSchema,
} from "../../../shared/contracts/announcements.ts";
import { pageRequestSchema } from "../../../shared/contracts/requests.ts";
import { dataResponseSchema, pageResponseSchema } from "../../../shared/contracts/responses.ts";
import { listAnnouncements } from "../../usecases/list-announcements.ts";
import { previewAnnouncement } from "../../usecases/preview-announcement.ts";
import { sendAnnouncement } from "../../usecases/send-announcement.ts";
import type { AppEnv } from "../app-env.ts";
import { requireAppAdmin, requireCookieSession } from "../auth/viewer-middleware.ts";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { pageResponse, successResponse } from "../responses.ts";

/**
 * 管理者のお知らせのAPI。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 */
export const announcementRoutes = new Hono<AppEnv>()
  .query(
    "/announcements",
    describeRoute({
      operationId: "listAnnouncements",
      summary: "List sent announcements",
      responses: {
        ...documentSuccess(
          200,
          "A page of the sent announcements, newest first.",
          pageResponseSchema(announcementSchema),
        ),
        ...documentProblems("VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    requireAppAdmin,
    jsonBody(),
    requestValidator("json", pageRequestSchema),
    async (c) => {
      const { items, ...pageInfo } = await listAnnouncements(
        c.var.dependencies,
        c.req.valid("json"),
      );
      return pageResponse<Announcement>(c, {
        ...pageInfo,
        items: items.map(({ id, createdAt, ...announcement }) => ({
          announcementId: id,
          ...announcement,
          createdAt: createdAt.toISOString(),
        })),
      });
    },
  )
  .query(
    "/announcements/preview",
    describeRoute({
      operationId: "previewAnnouncement",
      summary: "Check an announcement before sending it",
      description: "Validates the content and counts the recipients. Nothing is saved.",
      responses: {
        ...documentSuccess(
          200,
          "The number of recipients.",
          dataResponseSchema(announcementPreviewSchema),
        ),
        ...documentProblems("VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    requireAppAdmin,
    jsonBody(),
    requestValidator("json", announcementRequestSchema),
    async (c) =>
      successResponse<AnnouncementPreview>(c, await previewAnnouncement(c.var.dependencies)),
  )
  .post(
    "/announcements",
    describeRoute({
      operationId: "sendAnnouncement",
      summary: "Send an announcement to all users",
      responses: {
        ...documentSuccess(
          201,
          "The announcement was sent.",
          dataResponseSchema(sentAnnouncementSchema),
        ),
        ...documentProblems("VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    requireAppAdmin,
    jsonBody(),
    requestValidator("json", announcementRequestSchema),
    requireIdempotencyKey,
    async (c) => {
      const { responseStatus, data } = await sendAnnouncement(c.var.dependencies, {
        userId: c.var.viewer.userId,
        idempotencyKey: c.var.idempotencyKey,
        content: c.req.valid("json").content,
      });
      return successResponse<SentAnnouncement>(c, data, responseStatus);
    },
  );
