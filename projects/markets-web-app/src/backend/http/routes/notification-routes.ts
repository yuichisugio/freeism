import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import {
  listNotificationsRequestSchema,
  type Notification,
  type NotificationDetail,
  notificationDetailSchema,
  type NotificationReadState,
  notificationReadStateSchema,
  notificationSchema,
  type UnreadNotifications,
  unreadNotificationsSchema,
  updateNotificationRequestSchema,
} from "../../../shared/contracts/notifications.ts";
import { emptyRequestSchema } from "../../../shared/contracts/requests.ts";
import { dataResponseSchema, pageResponseSchema } from "../../../shared/contracts/responses.ts";
import { normalizeAmount } from "../../../shared/utils/amount.ts";
import { deleteNotification } from "../../usecases/delete-notification.ts";
import { getNotification } from "../../usecases/get-notification.ts";
import { listNotifications } from "../../usecases/list-notifications.ts";
import { markAllNotificationsRead } from "../../usecases/mark-all-notifications-read.ts";
import { updateNotification } from "../../usecases/update-notification.ts";
import type { AppEnv } from "../app-env.ts";
import { requireCookieSession } from "../auth/viewer-middleware.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { pageResponse, successResponse } from "../responses.ts";

/**
 * 本人の通知のAPI。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 */
export const notificationRoutes = new Hono<AppEnv>()
  .query(
    "/me/notifications",
    describeRoute({
      operationId: "listNotifications",
      summary: "List the user's notifications",
      description:
        "Searches only the titles and bodies of announcements. Filter other notifications by type.",
      responses: {
        ...documentSuccess(
          200,
          "A page of the notifications that match every condition, newest first.",
          pageResponseSchema(notificationSchema, unreadNotificationsSchema.entries),
        ),
        ...documentProblems("VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", listNotificationsRequestSchema),
    async (c) => {
      const { page, ...filter } = c.req.valid("json");
      const { page: notifications, unreadCount } = await listNotifications(c.var.dependencies, {
        userId: c.var.viewer.userId,
        filter,
        page,
      });
      return pageResponse<Notification, UnreadNotifications>(
        c,
        { ...notifications, items: notifications.items.map(toNotification) },
        { unreadCount },
      );
    },
  )
  .query(
    "/me/notifications/:notificationId",
    describeRoute({
      operationId: "getNotification",
      summary: "Get one of the user's notifications",
      description: "Does not mark the notification as read.",
      responses: {
        ...documentSuccess(
          200,
          "The notification with the current values of what it is about.",
          dataResponseSchema(notificationDetailSchema),
        ),
        ...documentProblems("RESOURCE_NOT_FOUND", "VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", emptyRequestSchema),
    async (c) =>
      successResponse<NotificationDetail>(
        c,
        toNotificationDetail(
          await getNotification(c.var.dependencies, {
            userId: c.var.viewer.userId,
            notificationId: c.req.param("notificationId"),
          }),
        ),
      ),
  )
  .patch(
    "/me/notifications/:notificationId",
    describeRoute({
      operationId: "updateNotification",
      summary: "Mark a notification as read or unread",
      responses: {
        ...documentSuccess(
          200,
          "The notification was updated.",
          dataResponseSchema(notificationReadStateSchema),
        ),
        ...documentProblems("RESOURCE_NOT_FOUND", "VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", updateNotificationRequestSchema),
    async (c) => {
      const { readAt, ...readState } = await updateNotification(c.var.dependencies, {
        userId: c.var.viewer.userId,
        notificationId: c.req.param("notificationId"),
        read: c.req.valid("json").read,
      });
      return successResponse<NotificationReadState>(c, {
        ...readState,
        readAt: readAt && readAt.toISOString(),
      });
    },
  )
  .post(
    "/me/notifications/read-all",
    describeRoute({
      operationId: "markAllNotificationsRead",
      summary: "Mark all of the user's notifications as read",
      responses: {
        ...documentSuccess(
          200,
          "All notifications were marked as read.",
          dataResponseSchema(unreadNotificationsSchema),
        ),
        ...documentProblems("VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", emptyRequestSchema),
    async (c) =>
      successResponse<UnreadNotifications>(
        c,
        await markAllNotificationsRead(c.var.dependencies, { userId: c.var.viewer.userId }),
      ),
  )
  .delete(
    "/me/notifications/:notificationId",
    describeRoute({
      operationId: "deleteNotification",
      summary: "Delete one of the user's notifications",
      responses: {
        204: { description: "The notification was deleted." },
        ...documentProblems("RESOURCE_NOT_FOUND"),
      },
    }),
    requireCookieSession,
    async (c) => {
      await deleteNotification(c.var.dependencies, {
        userId: c.var.viewer.userId,
        notificationId: c.req.param("notificationId"),
      });
      return c.body(null, 204);
    },
  );

// --------------------------------------------------

type NotificationView = Awaited<ReturnType<typeof listNotifications>>["page"]["items"][number];

function toNotification({ readAt, createdAt, ...notification }: NotificationView): Notification {
  return {
    ...notification,
    readAt: readAt && readAt.toISOString(),
    createdAt: createdAt.toISOString(),
  };
}

function toNotificationDetail({
  detail,
  content,
  ...notification
}: Awaited<ReturnType<typeof getNotification>>): NotificationDetail {
  return {
    ...toNotification({ ...notification, detail: null }),
    detail: detail && toDetail(detail),
    content,
  };
}

function toDetail({
  currentPrice,
  unitPrice,
  ...detail
}: NonNullable<Awaited<ReturnType<typeof getNotification>>["detail"]>) {
  return {
    ...detail,
    ...(currentPrice && { currentPrice: normalizeAmount(currentPrice) }),
    ...(unitPrice && { unitPrice: normalizeAmount(unitPrice) }),
  };
}
