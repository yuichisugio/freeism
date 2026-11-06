import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import {
  NOTIFICATION_READ_FILTERS,
  NOTIFICATION_TYPES,
} from "../../../shared/schemas/notifications";
import {
  type MyNotification,
  type MyNotificationDetail,
  myNotificationDetailBodySchema,
  myNotificationsBodySchema,
  type NotificationReadChange,
  notificationReadChangeBodySchema,
  type UnreadCount,
  unreadCountBodySchema,
} from "../../../shared/contracts/notifications";
import {
  deleteMyNotification,
  getMyNotification,
  listMyNotifications,
  markAllMyNotificationsRead,
  updateMyNotification,
} from "../../usecases/notifications/my-notifications";
import type { NotificationRepository } from "../../usecases/ports/notification-repository";
import type { V1Env } from "../api-env";
import { requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { jsonResponse, problemResponses, requestValidator, VALIDATION_PROBLEMS } from "../openapi";
import { pageResponse, successResponse } from "../success-response";

/**
 * 本人の通知の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 */
export interface NotificationRouteDependencies {
  createNotificationRepository: (env: Env) => NotificationRepository;
}

/**
 * 1ページの通知の件数。
 */
const PAGE_SIZE = 20;

/**
 * 通知の一覧が受け付ける本文。
 * 種類は1件以上で重複なしとし、検索語は前後の空白を除いてNFCへ正規化してから、Unicodeのコードポイント数で1〜100文字を検査する。
 * 省いた絞り込みとページは既定値にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1menotifications
 */
const listSchema = v.object({
  page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
  readFilter: v.optional(v.picklist(NOTIFICATION_READ_FILTERS), "ALL"),
  notificationTypes: v.optional(
    v.pipe(
      v.array(v.picklist(NOTIFICATION_TYPES)),
      v.minLength(1),
      v.check((types) => new Set(types).size === types.length),
    ),
  ),
  q: v.optional(
    v.pipe(v.string(), v.trim(), v.normalize("NFC"), v.nonEmpty(), v.maxCodePoints(100)),
  ),
});

/**
 * 既読・未読の変更が受け付ける本文。
 */
const updateSchema = v.object({ read: v.boolean() });

/**
 * 詳細とすべて既読が受け付ける本文`{}`。
 */
const emptyBodySchema = v.object({});

/**
 * 本文を受け付ける経路の失敗の応答。
 * 通知を指す経路は、通知がない場合の404を加える。
 */
const bodyProblemDescriptions = {
  400: "Malformed request",
  403: "Insufficient scope, account closed, or request origin rejected",
  ...VALIDATION_PROBLEMS,
};

/**
 * 通知がない場合の失敗の説明。
 */
const NOTIFICATION_NOT_FOUND = "The notification does not exist or belongs to another user";

/**
 * 本人の通知の一覧・詳細・既読と未読・すべて既読・削除の経路を作る。
 * どの経路も本人認証とし、受信者は認証した本人から決める。
 * `Idempotency-Key`と`version`は使わない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 * @see ./notification-routes.worker.test.ts
 */
export function createNotificationRoutes({
  createNotificationRepository,
}: NotificationRouteDependencies) {
  const emptyBody = [
    jsonBody(),
    requestValidator("json", emptyBodySchema, validationHook),
  ] as const;
  return new Hono<V1Env>()
    .query(
      "/me/notifications",
      describeRoute({
        operationId: "listMyNotifications",
        summary: "List my notifications",
        responses: {
          200: jsonResponse(
            "A page of my notifications and the total number of unread notifications",
            myNotificationsBodySchema,
          ),
          ...problemResponses(bodyProblemDescriptions),
        },
      }),
      requireScope("points:read"),
      jsonBody(),
      requestValidator("json", listSchema, validationHook),
      async (c) => {
        const { page, readFilter, notificationTypes, q } = c.req.valid("json");
        const { items, hasNext, unreadCount } = await listMyNotifications(
          createNotificationRepository(c.env),
          {
            userId: sessionUserOf(c).id,
            readFilter,
            notificationTypes: notificationTypes ?? null,
            query: q ?? null,
            page,
            pageSize: PAGE_SIZE,
          },
        );
        return pageResponse<MyNotification[], UnreadCount>(
          c,
          items,
          { page, pageSize: PAGE_SIZE, hasNext },
          { unreadCount },
        );
      },
    )
    .post(
      "/me/notifications/read-all",
      describeRoute({
        operationId: "markAllMyNotificationsRead",
        summary: "Mark all my notifications as read",
        responses: {
          200: jsonResponse("The number of unread notifications", unreadCountBodySchema),
          ...problemResponses(bodyProblemDescriptions),
        },
      }),
      requireScope("points:edit"),
      ...emptyBody,
      async (c) => {
        const result = await markAllMyNotificationsRead(createNotificationRepository(c.env), {
          userId: sessionUserOf(c).id,
          now: Date.now(),
        });
        return successResponse<UnreadCount>(c, result);
      },
    )
    .query(
      "/me/notifications/:notificationId",
      describeRoute({
        operationId: "getMyNotification",
        summary: "Get my notification",
        responses: {
          200: jsonResponse("My notification", myNotificationDetailBodySchema),
          ...problemResponses({ ...bodyProblemDescriptions, 404: NOTIFICATION_NOT_FOUND }),
        },
      }),
      requireScope("points:read"),
      ...emptyBody,
      async (c) => {
        const notification = await getMyNotification(createNotificationRepository(c.env), {
          userId: sessionUserOf(c).id,
          notificationId: c.req.param("notificationId"),
        });
        return successResponse<MyNotificationDetail>(c, notification);
      },
    )
    .patch(
      "/me/notifications/:notificationId",
      describeRoute({
        operationId: "updateMyNotification",
        summary: "Mark my notification as read or unread",
        responses: {
          200: jsonResponse(
            "The read state of the notification and the number of unread notifications",
            notificationReadChangeBodySchema,
          ),
          ...problemResponses({ ...bodyProblemDescriptions, 404: NOTIFICATION_NOT_FOUND }),
        },
      }),
      requireScope("points:edit"),
      jsonBody(),
      requestValidator("json", updateSchema, validationHook),
      async (c) => {
        const result = await updateMyNotification(createNotificationRepository(c.env), {
          userId: sessionUserOf(c).id,
          notificationId: c.req.param("notificationId"),
          read: c.req.valid("json").read,
          now: Date.now(),
        });
        return successResponse<NotificationReadChange>(c, result);
      },
    )
    .delete(
      "/me/notifications/:notificationId",
      describeRoute({
        operationId: "deleteMyNotification",
        summary: "Delete my notification",
        responses: {
          204: { description: "Deleted the notification" },
          ...problemResponses({
            403: "Insufficient scope, account closed, or request origin rejected",
            404: NOTIFICATION_NOT_FOUND,
          }),
        },
      }),
      requireScope("points:edit"),
      async (c) => {
        await deleteMyNotification(createNotificationRepository(c.env), {
          userId: sessionUserOf(c).id,
          notificationId: c.req.param("notificationId"),
        });
        return c.body(null, 204);
      },
    );
}
