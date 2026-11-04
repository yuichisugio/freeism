import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";
import * as v from "valibot";

import type { ProfileSectionRepository } from "../../usecases/ports/profile-section-repository";
import type { UserRepository } from "../../usecases/ports/user-repository";
import { getUserProfile } from "../../usecases/user-profile/get-user-profile";
import { updateUserProfile } from "../../usecases/user-profile/update-user-profile";
import type { V1Env } from "../api-env";
import { sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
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
 * 区画の公開設定。
 * `null`は受け付けない。
 */
const visibilitySchema = v.optional(v.boolean());

/**
 * 1つ以上の項目を持つオブジェクト。
 * 省いた項目は出力に含めないため、送った項目の数で判定する。
 */
function nonEmptyObject<const TEntries extends v.ObjectEntries>(entries: TEntries) {
  return v.pipe(v.object(entries), v.minEntries(1));
}

/**
 * 評価軸ごとの金額の公開設定の1件。
 * 残高と累計評価額の公開設定の少なくとも一方を持つ。
 */
const pointAmountVisibilitySchema = v.pipe(
  v.object({
    evaluationCriterionId: v.string(),
    isBalancePublic: visibilitySchema,
    isEvaluationTotalPublic: visibilitySchema,
  }),
  v.check(
    (item) => item.isBalancePublic !== undefined || item.isEvaluationTotalPublic !== undefined,
  ),
);

/**
 * 本人のプロフィールの設定が受け付ける本文。
 * 取得の応答と同じ入れ子の形とし、全体と各区画のどれも少なくとも1つの項目を持つ。
 * 表示名・説明はNFCへ正規化してから、Unicodeのコードポイント数で上限を検査する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#本人のプロフィール設定api
 */
const userProfilePatchSchema = nonEmptyObject({
  isPublic: visibilitySchema,
  basicInfo: v.optional(
    nonEmptyObject({
      isPublic: visibilitySchema,
      name: v.optional(v.pipe(v.string(), v.normalize("NFC"), v.nonEmpty(), v.maxCodePoints(100))),
      description: v.optional(v.pipe(v.string(), v.normalize("NFC"), v.maxCodePoints(500))),
    }),
  ),
  points: v.optional(
    nonEmptyObject({
      isPublic: visibilitySchema,
      items: v.optional(
        v.pipe(
          v.array(pointAmountVisibilitySchema),
          v.minLength(1),
          v.maxLength(100),
          v.check(
            (items) =>
              new Set(items.map((item) => item.evaluationCriterionId)).size === items.length,
          ),
        ),
      ),
    }),
  ),
  pointPackages: v.optional(nonEmptyObject({ isPublic: visibilitySchema })),
  connections: v.optional(nonEmptyObject({ isPublic: visibilitySchema })),
  history: v.optional(nonEmptyObject({ isPublic: visibilitySchema })),
});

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
  return (
    new Hono<V1Env>()
      // operationId: getPointsUser
      .query(
        "/users/:userId",
        jsonBody(),
        sValidator("json", emptyBodySchema, validationHook),
        async (c) =>
          successResponse(
            c,
            await getUserProfile(dependenciesOf(c.env), {
              userId: c.req.param("userId"),
              viewerId: c.var.sessionUser?.id ?? null,
            }),
          ),
      )
      // operationId: updatePointsUser
      .patch(
        "/users/:userId",
        jsonBody(),
        sValidator("json", userProfilePatchSchema, validationHook),
        async (c) =>
          successResponse(
            c,
            await updateUserProfile(dependenciesOf(c.env), {
              userId: c.req.param("userId"),
              actorId: sessionUserOf(c).id,
              patch: c.req.valid("json"),
            }),
          ),
      )
  );
}
