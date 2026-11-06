import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import {
  type AnnouncementPreview,
  announcementPreviewBodySchema,
  type AnnouncementSendResult,
  announcementSendResultBodySchema,
  type SentAnnouncement,
  sentAnnouncementsBodySchema,
} from "../../../shared/contracts/notifications";
import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import { announcementContentSchema } from "../../domain/notifications/announcement";
import {
  ANNOUNCEMENT_AUDIENCES,
  NOTIFICATION_TARGET_TYPES,
} from "../../domain/notifications/notification";
import { listAnnouncements } from "../../usecases/announcements/list-announcements";
import { previewAnnouncement } from "../../usecases/announcements/preview-announcement";
import { sendAnnouncement } from "../../usecases/announcements/send-announcement";
import type { AnnouncementRepository } from "../../usecases/ports/announcement-repository";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { jsonResponse, problemResponses, requestValidator, VALIDATION_PROBLEMS } from "../openapi";
import { pageResponse, successResponse } from "../success-response";
import type { EvaluationCriterionRouteDependencies } from "./evaluation-criterion-routes";
import type { OAuthClientRouteDependencies } from "./oauth-client-routes";
import type { PointPackageRouteDependencies } from "./point-package-routes";

/**
 * お知らせの経路が使う実装。
 * 対象の管理権限は、評価軸・パッケージ・OAuthクライアントの経路と同じ保存先で確かめる。
 */
export type AnnouncementRouteDependencies = Pick<
  EvaluationCriterionRouteDependencies,
  | "createEvaluationCriterionRepository"
  | "createTargetAdminRepository"
  | "createUserRepository"
  | "createIdempotencyDependencies"
  | "logWriter"
> &
  Pick<PointPackageRouteDependencies, "createPointPackageRepository"> &
  Pick<OAuthClientRouteDependencies, "createOAuthClientRepository"> & {
    createAnnouncementRepository: (env: Env) => AnnouncementRepository;
  };

/**
 * 対象の種類とID。
 * `targetId`は、アプリ全体では指定せず、ほかの対象では必須とする。
 */
const targetEntries = {
  targetType: v.picklist(NOTIFICATION_TARGET_TYPES),
  targetId: v.optional(v.pipe(v.string(), v.nonEmpty())),
};

/**
 * アプリ全体だけが`targetId`を持たないかを判定する。
 */
function hasTargetIdOnlyIfNeeded({
  targetType,
  targetId,
}: {
  targetType: string;
  targetId?: string | undefined;
}): boolean {
  return (targetType === "APP") === (targetId === undefined);
}

/**
 * 送信済みの一覧が受け付ける本文。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1announcements
 */
const listSchema = v.pipe(
  v.object({
    ...targetEntries,
    page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
  }),
  v.forward(
    v.check((body) => hasTargetIdOnlyIfNeeded(body)),
    ["targetId"],
  ),
);

/**
 * 確認と送信で共通の本文の項目。
 */
const announcementEntries = {
  ...targetEntries,
  audience: v.picklist(ANNOUNCEMENT_AUDIENCES),
  content: announcementContentSchema,
};

/**
 * 確認が受け付ける本文。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1announcementspreview
 */
const previewSchema = v.pipe(
  v.object(announcementEntries),
  v.forward(
    v.check((body) => hasTargetIdOnlyIfNeeded(body)),
    ["targetId"],
  ),
);

/**
 * 送信が受け付ける本文。
 * 確認と同じ項目と検査に、確認で受け取った`validationHash`を加える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1announcements
 */
const sendSchema = v.pipe(
  v.object({
    ...announcementEntries,
    validationHash: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
  }),
  v.forward(
    v.check((body) => hasTargetIdOnlyIfNeeded(body)),
    ["targetId"],
  ),
);

/**
 * お知らせの確認・送信・送信済み一覧の経路を作る。
 * どの経路も本人認証とし、対象の管理者（アプリ全体では`appAdmin`）に限る。
 * 送信だけ`Idempotency-Key`を求める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 * @see ./announcement-routes.worker.test.ts
 */
export function createAnnouncementRoutes(dependencies: AnnouncementRouteDependencies) {
  const announcementDependenciesOf = (env: Env) => ({
    criteria: dependencies.createEvaluationCriterionRepository(env),
    pointPackages: dependencies.createPointPackageRepository(env),
    oauthClients: dependencies.createOAuthClientRepository(env),
    admins: dependencies.createTargetAdminRepository(env),
    users: dependencies.createUserRepository(env),
    announcements: dependencies.createAnnouncementRepository(env),
  });
  return new Hono<V1Env>()
    .query(
      "/announcements",
      describeRoute({
        operationId: "listAnnouncements",
        summary: "List sent announcements",
        responses: {
          200: jsonResponse("A page of sent announcements", sentAnnouncementsBodySchema),
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The target does not exist",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:read"),
      jsonBody(),
      requestValidator("json", listSchema, validationHook),
      async (c) => {
        const { items, ...pageInfo } = await listAnnouncements(announcementDependenciesOf(c.env), {
          ...c.req.valid("json"),
          actorId: sessionUserOf(c).id,
        });
        return pageResponse<SentAnnouncement[]>(c, items, pageInfo);
      },
    )
    .query(
      "/announcements/preview",
      describeRoute({
        operationId: "previewAnnouncement",
        summary: "Preview an announcement",
        responses: {
          200: jsonResponse(
            "The target name and the number of recipients to confirm",
            announcementPreviewBodySchema,
          ),
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The target does not exist",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:admin"),
      jsonBody(),
      requestValidator("json", previewSchema, validationHook),
      async (c) => {
        const preview = await previewAnnouncement(announcementDependenciesOf(c.env), {
          request: c.req.valid("json"),
          actorId: sessionUserOf(c).id,
          now: Date.now(),
        });
        return successResponse<AnnouncementPreview>(c, preview);
      },
    )
    .post(
      "/announcements",
      describeRoute({
        operationId: "sendAnnouncement",
        summary: "Send an announcement",
        responses: {
          201: jsonResponse("The sent announcement", announcementSendResultBodySchema),
          ...problemResponses({
            400: "Malformed request or Idempotency-Key required",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The target does not exist",
            409: "Confirmation changed or Idempotency-Key reused",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:admin"),
      jsonBody(),
      requestValidator("json", sendSchema, validationHook),
      requireIdempotencyKey,
      async (c) => {
        const { validationHash, ...request } = c.req.valid("json");
        const actorId = sessionUserOf(c).id;
        const result = await sendAnnouncement(
          {
            ...announcementDependenciesOf(c.env),
            idempotency: dependencies.createIdempotencyDependencies(c.env, auditContextOf(c)),
            logWriter: dependencies.logWriter,
            clock: Date.now,
          },
          {
            request,
            actorId,
            validationHash,
            idempotentRequest: {
              scope: {
                owner: { userId: actorId },
                operation: "ANNOUNCEMENT_SEND",
                idempotencyKey: c.var.idempotencyKey,
              },
              requestHash: await hashCanonicalJson(c.req.valid("json")),
              now: Date.now(),
            },
            audit: auditContextOf(c),
          },
        );
        return successResponse<AnnouncementSendResult>(c, result.data, result.status);
      },
    );
}
