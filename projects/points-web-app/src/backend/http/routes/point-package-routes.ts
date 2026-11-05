import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";
import * as v from "valibot";

import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import {
  POINT_PACKAGE_COMPONENT_LIMIT,
  POINT_PACKAGE_STATUSES,
  type PointPackageComponent,
} from "../../domain/point-packages/point-package";
import type { IdempotencyDependencies } from "../../usecases/idempotency/execute-idempotently";
import { createPointPackage } from "../../usecases/point-packages/create-point-package";
import { deletePointPackage } from "../../usecases/point-packages/delete-point-package";
import { getPointPackage } from "../../usecases/point-packages/get-point-package";
import { updatePointPackage } from "../../usecases/point-packages/update-point-package";
import type { AuditContext, LogWriter } from "../../usecases/ports/log-writer";
import type { NotificationRepository } from "../../usecases/ports/notification-repository";
import type { PointPackageRepository } from "../../usecases/ports/point-package-repository";
import type { TargetAdminRepository } from "../../usecases/ports/target-admin-repository";
import type { UserRepository } from "../../usecases/ports/user-repository";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { sessionUserOf } from "../auth/authentication-middleware";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { deleteQuerySchema, relatedUrlSchema } from "../request-schemas";
import { pageResponse, successResponse } from "../success-response";

/**
 * パッケージの経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 * 管理者所属の保存先は、標準の解除に操作者のセッションを渡すため、要求のヘッダーも受け取る。
 */
export interface PointPackageRouteDependencies {
  createPointPackageRepository: (env: Env) => PointPackageRepository;
  createTargetAdminRepository: (env: Env, headers: Headers) => TargetAdminRepository;
  createUserRepository: (env: Env) => UserRepository;
  createNotificationRepository: (env: Env) => NotificationRepository;
  createIdempotencyDependencies: (env: Env, logContext: AuditContext) => IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * パッケージの名前。
 * NFCへ正規化してから、Unicodeのコードポイント数で1〜30文字を検査する。
 */
export const nameSchema = v.pipe(v.string(), v.normalize("NFC"), v.nonEmpty(), v.maxCodePoints(30));

/**
 * パッケージの説明の文字列。
 * NFCへ正規化してから、0〜500文字かつUTF-8で2,000バイト以下を検査する。
 */
export const descriptionTextSchema = v.pipe(
  v.string(),
  v.normalize("NFC"),
  v.maxCodePoints(500),
  v.maxBytes(2_000),
);

/**
 * パッケージの説明。
 * 説明の文字列か`null`とし、空文字は`null`にする。
 */
const descriptionSchema = v.pipe(
  v.nullable(descriptionTextSchema),
  v.transform((description) => (description === "" ? null : description)),
);

/**
 * 構成要素の割合。
 * 正の安全整数とする。
 */
const weightSchema = v.pipe(v.number(), v.safeInteger(), v.minValue(1));

/**
 * 全構成。
 * 1〜1,000件とし、配列の順を表示順として、種類とIDの組の構成要素にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1point-packages
 */
const componentsSchema = v.pipe(
  v.array(
    v.variant("type", [
      v.object({
        type: v.literal("AXIS"),
        evaluationCriterionId: v.pipe(v.string(), v.nonEmpty()),
        weight: weightSchema,
      }),
      v.object({
        type: v.literal("PACKAGE"),
        pointPackageId: v.pipe(v.string(), v.nonEmpty()),
        weight: weightSchema,
      }),
    ]),
  ),
  v.minLength(1),
  v.maxLength(POINT_PACKAGE_COMPONENT_LIMIT),
  v.transform((components) =>
    components.map((component): PointPackageComponent => ({
      type: component.type,
      id: component.type === "AXIS" ? component.evaluationCriterionId : component.pointPackageId,
      weight: component.weight,
    })),
  ),
);

/**
 * 名前と構成を除く、作成と更新で共通の設定の項目。
 * どの項目も任意とし、説明のほかは`null`を受け付けない。
 */
const settingEntries = {
  description: v.optional(descriptionSchema),
  relatedUrl: v.optional(relatedUrlSchema),
  status: v.optional(v.picklist(POINT_PACKAGE_STATUSES)),
  isPublic: v.optional(v.boolean()),
};

/**
 * パッケージの作成が受け付ける本文。
 */
const createSchema = v.object({
  name: nameSchema,
  components: componentsSchema,
  ...settingEntries,
});

/**
 * パッケージの更新が受け付ける本文。
 * `expectedVersion`のほかに、1つ以上の設定の項目を持つ。
 * 省いた項目は出力に含めないため、送った項目の数で判定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1point-packagespointpackageid
 */
const patchSchema = v.pipe(
  v.object({
    expectedVersion: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
    name: v.optional(nameSchema),
    components: v.optional(componentsSchema),
    ...settingEntries,
  }),
  v.minEntries(2),
);

/**
 * パッケージの詳細の取得が受け付ける本文。
 * `page`・`pageSize`は、直接の構成要素のページに使う。
 */
const querySchema = v.object({
  page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
  pageSize: v.optional(
    v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(POINT_PACKAGE_COMPONENT_LIMIT)),
    20,
  ),
});

/**
 * パッケージの作成・詳細の取得・更新・完全削除の経路を作る。
 * 作成はログインした利用者が、更新・完全削除はそのパッケージの管理者または`appAdmin`が行う。
 * 詳細の取得は任意の本人認証とし、管理者と`appAdmin`には管理用の範囲を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの管理api
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1point-packagespointpackageid
 * @see ./point-package-routes.worker.test.ts
 */
export function createPointPackageRoutes(dependencies: PointPackageRouteDependencies) {
  const managementOf = (env: Env, headers: Headers) => ({
    pointPackages: dependencies.createPointPackageRepository(env),
    admins: dependencies.createTargetAdminRepository(env, headers),
    logWriter: dependencies.logWriter,
  });
  return (
    new Hono<V1Env>()
      // operationId: createPointPackage
      .post(
        "/point-packages",
        jsonBody(),
        sValidator("json", createSchema, validationHook),
        requireIdempotencyKey,
        async (c) => {
          const draft = c.req.valid("json");
          const actorId = sessionUserOf(c).id;
          const result = await createPointPackage(
            {
              pointPackages: dependencies.createPointPackageRepository(c.env),
              idempotency: dependencies.createIdempotencyDependencies(c.env, auditContextOf(c)),
              logWriter: dependencies.logWriter,
            },
            {
              actorId,
              draft,
              request: {
                scope: {
                  owner: { userId: actorId },
                  operation: "POINT_PACKAGE_CREATE",
                  idempotencyKey: c.var.idempotencyKey,
                },
                requestHash: await hashCanonicalJson(draft),
                now: Date.now(),
              },
              audit: auditContextOf(c),
            },
          );
          return successResponse(c, result.data, result.status);
        },
      )
      // operationId: getPointPackage
      .query(
        "/point-packages/:pointPackageId",
        jsonBody(),
        sValidator("json", querySchema, validationHook),
        async (c) => {
          const { page, pageSize } = c.req.valid("json");
          const { view, pageInfo } = await getPointPackage(
            {
              ...managementOf(c.env, c.req.raw.headers),
              users: dependencies.createUserRepository(c.env),
            },
            {
              id: c.req.param("pointPackageId"),
              viewerId: c.var.sessionUser?.id ?? null,
              page,
              pageSize,
            },
          );
          return pageResponse(c, view, pageInfo);
        },
      )
      // operationId: updatePointPackage
      .patch(
        "/point-packages/:pointPackageId",
        jsonBody(),
        sValidator("json", patchSchema, validationHook),
        async (c) => {
          const { expectedVersion, ...patch } = c.req.valid("json");
          return successResponse(
            c,
            await updatePointPackage(managementOf(c.env, c.req.raw.headers), {
              id: c.req.param("pointPackageId"),
              actorId: sessionUserOf(c).id,
              expectedVersion,
              patch,
              audit: auditContextOf(c),
            }),
          );
        },
      )
      // operationId: deletePointPackage
      .delete(
        "/point-packages/:pointPackageId",
        sValidator("query", deleteQuerySchema, validationHook),
        async (c) => {
          await deletePointPackage(managementOf(c.env, c.req.raw.headers), {
            id: c.req.param("pointPackageId"),
            actorId: sessionUserOf(c).id,
            expectedVersion: c.req.valid("query").expectedVersion,
            audit: auditContextOf(c),
          });
          return c.body(null, 204);
        },
      )
  );
}
