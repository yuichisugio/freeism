import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import type { ProfileSectionRepository } from "../../usecases/ports/profile-section-repository";
import type { UserRepository } from "../../usecases/ports/user-repository";
import { getUserProfile } from "../../usecases/user-profile/get-user-profile";
import { updateUserProfile } from "../../usecases/user-profile/update-user-profile";
import type { V1Env } from "../api-env";
import { optionalReadScope, requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { requestValidator } from "../openapi";
import { profileSettingsSchema } from "../schemas/settings-schemas";
import { successResponse } from "../success-response";

/**
 * 利用者の詳細とプロフィールの設定の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 */
export interface UserProfileRouteDependencies {
  createUserRepository: (env: Env) => UserRepository;
  createProfileSectionRepository: (env: Env) => ProfileSectionRepository;
}

/**
 * 利用者の詳細の取得が受け付ける本文`{}`。
 */
const emptyBodySchema = v.object({});

/**
 * 本人のプロフィールの設定で指定できる、金額の公開設定の最大件数。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#本人のプロフィール設定api
 */
const POINT_ITEM_LIMIT = 100;

/**
 * 本人のプロフィールの設定が受け付ける本文。
 */
const userProfilePatchSchema = profileSettingsSchema(POINT_ITEM_LIMIT);

/**
 * 利用者の詳細の取得と、本人のプロフィールの設定の経路を作る。
 * 取得は任意の本人認証とし、本人には本人用の詳細を返す。
 * 設定は本人認証を求め、`userId`は本人のIDに限る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#利用者のプロフィール取得api
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#本人のプロフィール設定api
 * @see ./user-profile-routes.worker.test.ts
 */
export function createUserProfileRoutes({
  createUserRepository,
  createProfileSectionRepository,
}: UserProfileRouteDependencies) {
  const dependenciesOf = (env: Env) => ({
    users: createUserRepository(env),
    profileSections: createProfileSectionRepository(env),
  });
  return new Hono<V1Env>()
    .query(
      "/users/:userId",
      describeRoute({ operationId: "getPointsUser", summary: "Get a user profile" }),
      optionalReadScope,
      jsonBody(),
      requestValidator("json", emptyBodySchema, validationHook),
      async (c) =>
        successResponse(
          c,
          await getUserProfile(dependenciesOf(c.env), {
            userId: c.req.param("userId"),
            viewerId: c.var.sessionUser?.id ?? null,
          }),
        ),
    )
    .patch(
      "/users/:userId",
      describeRoute({ operationId: "updatePointsUser", summary: "Update my user profile" }),
      requireScope("points:edit"),
      jsonBody(),
      requestValidator("json", userProfilePatchSchema, validationHook),
      async (c) =>
        successResponse(
          c,
          await updateUserProfile(dependenciesOf(c.env), {
            userId: c.req.param("userId"),
            actorId: sessionUserOf(c).id,
            patch: c.req.valid("json"),
          }),
        ),
    );
}
