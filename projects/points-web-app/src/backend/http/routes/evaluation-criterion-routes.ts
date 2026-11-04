import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";
import * as v from "valibot";

import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import { findAmountTextIssue } from "../../../shared/utils/amount-text";
import {
  AUTO_DISTRIBUTION_MODES,
  EVALUATION_CRITERION_STATUSES,
} from "../../domain/evaluation-criteria/evaluation-criterion";
import { parseAmount } from "../../domain/money/amount";
import { createEvaluationCriterion } from "../../usecases/evaluation-criteria/create-evaluation-criterion";
import { deleteEvaluationCriterion } from "../../usecases/evaluation-criteria/delete-evaluation-criterion";
import { getEvaluationCriterion } from "../../usecases/evaluation-criteria/get-evaluation-criterion";
import { updateEvaluationCriterion } from "../../usecases/evaluation-criteria/update-evaluation-criterion";
import type { EvaluationCriterionRepository } from "../../usecases/ports/evaluation-criterion-repository";
import type { IdempotencyResultRepository } from "../../usecases/ports/idempotency-result-repository";
import type { LogWriter } from "../../usecases/ports/log-writer";
import type { TargetAdminRepository } from "../../usecases/ports/target-admin-repository";
import type { UserRepository } from "../../usecases/ports/user-repository";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { sessionUserOf } from "../auth/authentication-middleware";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { pageResponse, successResponse } from "../success-response";

/**
 * 評価軸の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 * 管理者所属の保存先は、標準の解除に操作者のセッションを渡すため、要求のヘッダーも受け取る。
 */
export interface EvaluationCriterionRouteDependencies {
  createEvaluationCriterionRepository: (env: Env) => EvaluationCriterionRepository;
  createTargetAdminRepository: (env: Env, headers: Headers) => TargetAdminRepository;
  createUserRepository: (env: Env) => UserRepository;
  createIdempotencyResultRepository: (env: Env) => IdempotencyResultRepository;
  logWriter: LogWriter;
}

/**
 * HTTPSのURLか。
 */
function isHttpsUrl(text: string): boolean {
  return new URL(text).protocol === "https:";
}

/**
 * 名前と説明を除く、作成と更新で共通の設定の項目。
 * どの項目も任意とし、`null`は受け付けない。
 * 最小単位は書式と桁数を検査してから十進数へ変え、正の値に限る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1evaluation-criteria
 */
const settingEntries = {
  relatedUrl: v.optional(
    v.pipe(
      v.array(v.pipe(v.string(), v.maxLength(2_048), v.url(), v.check(isHttpsUrl))),
      v.maxLength(20),
    ),
  ),
  status: v.optional(v.picklist(EVALUATION_CRITERION_STATUSES)),
  isPublic: v.optional(v.boolean()),
  transferEnabled: v.optional(v.boolean()),
  exchangeEnabled: v.optional(v.boolean()),
  buyNowEnabled: v.optional(v.boolean()),
  autoDistributionMode: v.optional(v.picklist(AUTO_DISTRIBUTION_MODES)),
  minimumUnit: v.optional(
    v.pipe(
      v.string(),
      v.check((text) => findAmountTextIssue(text) === null),
      v.transform(parseAmount),
      v.check((amount) => amount.isGreaterThan(0)),
    ),
  ),
};

/**
 * 評価軸の名前。
 * NFCへ正規化してから、Unicodeのコードポイント数で1〜30文字を検査する。
 */
const nameSchema = v.pipe(v.string(), v.normalize("NFC"), v.nonEmpty(), v.maxCodePoints(30));

/**
 * 評価軸の説明。
 * 前後の空白は除かずにNFCへ正規化し、1〜200文字を検査する。
 */
const descriptionSchema = v.pipe(
  v.string(),
  v.normalize("NFC"),
  v.nonEmpty(),
  v.maxCodePoints(200),
);

/**
 * 評価軸の作成が受け付ける本文。
 */
const createSchema = v.object({
  name: nameSchema,
  description: descriptionSchema,
  ...settingEntries,
});

/**
 * 評価軸の更新が受け付ける本文。
 * `expectedVersion`のほかに、1つ以上の設定の項目を持つ。
 * 省いた項目は出力に含めないため、送った項目の数で判定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1evaluation-criteriaevaluationcriterionid
 */
const patchSchema = v.pipe(
  v.object({
    expectedVersion: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
    name: v.optional(nameSchema),
    description: v.optional(descriptionSchema),
    ...settingEntries,
  }),
  v.minEntries(2),
);

/**
 * 評価軸の詳細の取得が受け付ける本文。
 * `evaluationMonth`はUTCの年月を表す`YYYY-MM`とする。
 */
const querySchema = v.object({
  page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
  evaluationMonth: v.optional(v.pipe(v.string(), v.regex(/^\d{4}-(?:0[1-9]|1[0-2])$/))),
});

/**
 * 評価軸の完全削除が受け付けるクエリ。
 */
const deleteQuerySchema = v.object({
  expectedVersion: v.pipe(v.string(), v.regex(/^[1-9]\d*$/), v.transform(Number), v.safeInteger()),
});

/**
 * 評価軸の作成・詳細の取得・更新・完全削除の経路を作る。
 * 作成はログインした利用者が、更新・完全削除はその軸の管理者または`appAdmin`が行う。
 * 詳細の取得は任意の本人認証とし、管理者と`appAdmin`には管理用の範囲を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除のapi
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 * @see ./evaluation-criterion-routes.worker.test.ts
 */
export function createEvaluationCriterionRoutes(
  dependencies: EvaluationCriterionRouteDependencies,
) {
  const managementOf = (env: Env, headers: Headers) => ({
    criteria: dependencies.createEvaluationCriterionRepository(env),
    admins: dependencies.createTargetAdminRepository(env, headers),
    logWriter: dependencies.logWriter,
  });
  return (
    new Hono<V1Env>()
      // operationId: createEvaluationCriterion
      .post(
        "/evaluation-criteria",
        jsonBody(),
        sValidator("json", createSchema, validationHook),
        requireIdempotencyKey,
        async (c) => {
          const draft = c.req.valid("json");
          const actorId = sessionUserOf(c).id;
          const result = await createEvaluationCriterion(
            {
              criteria: dependencies.createEvaluationCriterionRepository(c.env),
              idempotencyResults: dependencies.createIdempotencyResultRepository(c.env),
              logWriter: dependencies.logWriter,
            },
            {
              actorId,
              draft,
              request: {
                scope: {
                  owner: { userId: actorId },
                  operation: "EVALUATION_CRITERION_CREATE",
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
      // operationId: getEvaluationCriterion
      .query(
        "/evaluation-criteria/:evaluationCriterionId",
        jsonBody(),
        sValidator("json", querySchema, validationHook),
        async (c) => {
          const { view, pageInfo } = await getEvaluationCriterion(
            {
              ...managementOf(c.env, c.req.raw.headers),
              users: dependencies.createUserRepository(c.env),
            },
            {
              id: c.req.param("evaluationCriterionId"),
              viewerId: c.var.sessionUser?.id ?? null,
              page: c.req.valid("json").page,
            },
          );
          return pageResponse(c, view, pageInfo);
        },
      )
      // operationId: updateEvaluationCriterion
      .patch(
        "/evaluation-criteria/:evaluationCriterionId",
        jsonBody(),
        sValidator("json", patchSchema, validationHook),
        async (c) => {
          const { expectedVersion, ...patch } = c.req.valid("json");
          return successResponse(
            c,
            await updateEvaluationCriterion(managementOf(c.env, c.req.raw.headers), {
              id: c.req.param("evaluationCriterionId"),
              actorId: sessionUserOf(c).id,
              expectedVersion,
              patch,
              audit: auditContextOf(c),
            }),
          );
        },
      )
      // operationId: deleteEvaluationCriterion
      .delete(
        "/evaluation-criteria/:evaluationCriterionId",
        sValidator("query", deleteQuerySchema, validationHook),
        async (c) => {
          await deleteEvaluationCriterion(managementOf(c.env, c.req.raw.headers), {
            id: c.req.param("evaluationCriterionId"),
            actorId: sessionUserOf(c).id,
            expectedVersion: c.req.valid("query").expectedVersion,
            audit: auditContextOf(c),
          });
          return c.body(null, 204);
        },
      )
  );
}
