import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import {
  DATA_EXPORT_BYTE_LIMIT,
  DATA_EXPORT_FORMAT_VERSION,
} from "../../../shared/contracts/data-export";
import {
  type SettingsRestorePreview,
  settingsRestorePreviewBodySchema,
  type SettingsRestoreResult,
  settingsRestoreResultBodySchema,
} from "../../../shared/contracts/settings-restore";
import { boundedArray, idSchema } from "../../../shared/schemas/common";
import { profileSettingsSchema } from "../../../shared/schemas/user-profile";
import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import { SETTINGS_RESTORE_LIMITS } from "../../domain/data-export/data-export-document";
import { EXCHANGE_RATE_STATUSES } from "../../domain/exchange-rates/exchange-rate";
import type { PointPackageVersionSource } from "../../domain/point-packages/point-package-expansion";
import type { IdempotencyDependencies } from "../../usecases/idempotency/execute-idempotently";
import type { AuditContext, LogWriter } from "../../usecases/ports/log-writer";
import type { SettingsRestoreRepository } from "../../usecases/ports/settings-restore-repository";
import type { RestoreSettings } from "../../usecases/settings-restores/plan-settings-restore";
import {
  commitSettingsRestore,
  previewSettingsRestore,
} from "../../usecases/settings-restores/settings-restore";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { hasScopes, requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { jsonResponse, problemResponses, requestValidator, VALIDATION_PROBLEMS } from "../openapi";
import { positiveAmountSchema } from "../request-schemas";
import {
  autoDistributionSettingSchema,
  evaluationCriterionCreateSchema,
  pointPackageCreateSchema,
} from "../schemas/settings-schemas";
import { successResponse } from "../success-response";

/**
 * 設定復元の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 */
export interface SettingsRestoreRouteDependencies {
  createSettingsRestoreRepository: (env: Env) => SettingsRestoreRepository;
  createPointPackageVersionSource: (env: Env) => PointPackageVersionSource;
  createIdempotencyDependencies: (env: Env, logContext: AuditContext) => IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * 件数の上限を超えたことを表す、入力エラーのコード。
 */
const LIMIT_EXCEEDED = "SETTINGS_RESTORE_LIMIT_EXCEEDED";

/**
 * 同じIDを重ねて指定した2件目以降の要素を、入力エラーの項目とする。
 * 要素の数に比例する計算で済むよう、配列ごとに各キーの最初の位置を1回だけ求める。
 */
function uniqueItems<TItem>(keyOf: (item: TItem) => string) {
  const firstIndexes = new WeakMap<TItem[], Map<string, number>>();
  const firstIndexesOf = (items: TItem[]) => {
    let indexes = firstIndexes.get(items);
    if (indexes === undefined) {
      indexes = new Map();
      for (const [index, item] of items.entries()) {
        const key = keyOf(item);
        if (!indexes.has(key)) indexes.set(key, index);
      }
      firstIndexes.set(items, indexes);
    }
    return indexes;
  };
  return v.checkItems<TItem[], undefined>(
    (item, index, items) => firstIndexesOf(items).get(keyOf(item)) === index,
    undefined,
  );
}

/**
 * 交換倍率の1件。
 * 方向を対象のキーとし、同じ評価軸どうしの方向を交換先の項目の誤りとする。
 * ファイルの`version`は更新の根拠にしないため、読まない。
 */
const exchangeRateSchema = v.pipe(
  v.object({
    sourceEvaluationCriterionId: idSchema,
    targetEvaluationCriterionId: idSchema,
    // 交換倍率は、金額の文字列と同じ書式と桁数の正の値とする。
    multiplier: positiveAmountSchema,
    status: v.picklist(EXCHANGE_RATE_STATUSES),
  }),
  v.forward(
    v.check((rate) => rate.sourceEvaluationCriterionId !== rate.targetEvaluationCriterionId),
    ["targetEvaluationCriterionId"],
  ),
);

/**
 * 配列ならその要素を、それ以外は空の配列を返す。
 * 件数の先の検査で使い、型の誤りは後ろのスキーマが返す。
 */
function itemsOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * オブジェクトなら指定した項目の値を、それ以外は`undefined`を返す。
 */
function entryOf(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

/**
 * 復元する設定。
 * エクスポートの`settings`の区画を受け付け、OAuthクライアントの区画は読まない。
 * 評価軸・パッケージは作成APIの項目に`id`を加え、ファイルの`version`は更新の根拠にしないため読まない。
 * 同じ区画で同じIDや方向を重ねられない。
 * 評価軸とパッケージの合計、交換倍率、パッケージの構成要素の合計、金額の公開設定の件数を上限まで受け付ける。
 * 件数は要素を検証する前に検査し、上限を超えれば上限の誤り1件だけを返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1mesettings-restorespreview
 */
const settingsSchema = v.pipe(
  v.unknown(),
  v.check(
    (settings) =>
      itemsOf(entryOf(settings, "evaluationCriteria")).length +
        itemsOf(entryOf(settings, "pointPackages")).length <=
      SETTINGS_RESTORE_LIMITS.targets,
    LIMIT_EXCEEDED,
  ),
  v.check(
    (settings) =>
      itemsOf(entryOf(settings, "pointPackages")).reduce<number>(
        (sum, pointPackage) => sum + itemsOf(entryOf(pointPackage, "components")).length,
        0,
      ) <= SETTINGS_RESTORE_LIMITS.components,
    LIMIT_EXCEEDED,
  ),
  v.object({
    profile: v.optional(profileSettingsSchema(SETTINGS_RESTORE_LIMITS.pointItems, LIMIT_EXCEEDED)),
    pointPackageRegistration: v.optional(autoDistributionSettingSchema),
    evaluationCriteria: v.optional(
      v.pipe(
        v.array(v.object({ id: idSchema, ...evaluationCriterionCreateSchema.entries })),
        uniqueItems(({ id }) => id),
      ),
    ),
    pointPackages: v.optional(
      v.pipe(
        v.array(v.object({ id: idSchema, ...pointPackageCreateSchema.entries })),
        uniqueItems(({ id }) => id),
      ),
    ),
    exchangeRates: v.optional(
      v.pipe(
        boundedArray(exchangeRateSchema, SETTINGS_RESTORE_LIMITS.exchangeRates, LIMIT_EXCEEDED),
        uniqueItems(
          (rate) => `${rate.sourceEvaluationCriterionId}|${rate.targetEvaluationCriterionId}`,
        ),
      ),
    ),
  }),
);

/**
 * 設定復元の確認が受け付ける本文。
 * 対応する形式のバージョンだけを受け付ける。
 */
const previewSchema = v.object({
  formatVersion: v.literal(DATA_EXPORT_FORMAT_VERSION),
  settings: settingsSchema,
});

/**
 * 設定復元の確定が受け付ける本文。
 * 確認と同じ項目と検査に、確認で受け取った`validationHash`を加える。
 */
const commitSchema = v.object({
  ...previewSchema.entries,
  validationHash: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
});

/**
 * 設定復元の確認と確定の経路を作る。
 * 本人認証とし、退会済みの本人は共通の処理が拒否する。
 * OAuth認証は`points:edit`を求め、既存の評価軸・パッケージの更新か交換倍率を含めば、計画のときに`points:admin`も求める。
 * 本文は、設定と`validationHash`を含めて5MiBまで受け付ける。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1mesettings-restorespreview
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1mesettings-restores
 * @see ./settings-restore-routes.worker.test.ts
 */
export function createSettingsRestoreRoutes(dependencies: SettingsRestoreRouteDependencies) {
  const planningOf = (env: Env) => ({
    settingsRestores: dependencies.createSettingsRestoreRepository(env),
    pointPackageVersions: dependencies.createPointPackageVersionSource(env),
  });
  return new Hono<V1Env>()
    .query(
      "/me/settings-restores/preview",
      describeRoute({
        operationId: "previewSettingsRestore",
        summary: "Preview a settings restore",
        responses: {
          200: jsonResponse("The plan of the restore to confirm", settingsRestorePreviewBodySchema),
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            409: "A target to update has been changed or cannot be used",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:edit"),
      jsonBody(DATA_EXPORT_BYTE_LIMIT),
      requestValidator("json", previewSchema, validationHook),
      async (c) => {
        const { settings } = c.req.valid("json");
        return successResponse<SettingsRestorePreview>(
          c,
          await previewSettingsRestore(planningOf(c.env), {
            actorId: sessionUserOf(c).id,
            settings: restoreSettingsOf(settings),
            settingsHash: await hashCanonicalJson(settings),
            administrationAllowed: hasScopes(c, "points:admin"),
          }),
        );
      },
    )
    .post(
      "/me/settings-restores",
      describeRoute({
        operationId: "commitSettingsRestore",
        summary: "Commit a settings restore",
        responses: {
          200: jsonResponse("The restored targets", settingsRestoreResultBodySchema),
          ...problemResponses({
            400: "Malformed request or Idempotency-Key required",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            409: "Confirmation changed, a target cannot be used, or Idempotency-Key reused",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:edit"),
      jsonBody(DATA_EXPORT_BYTE_LIMIT),
      requestValidator("json", commitSchema, validationHook),
      requireIdempotencyKey,
      async (c) => {
        const { settings, validationHash } = c.req.valid("json");
        const actorId = sessionUserOf(c).id;
        const settingsHash = await hashCanonicalJson(settings);
        const result = await commitSettingsRestore(
          {
            ...planningOf(c.env),
            idempotency: dependencies.createIdempotencyDependencies(c.env, auditContextOf(c)),
            logWriter: dependencies.logWriter,
          },
          {
            actorId,
            settings: restoreSettingsOf(settings),
            settingsHash,
            validationHash,
            administrationAllowed: hasScopes(c, "points:admin"),
            request: {
              scope: {
                owner: { userId: actorId },
                operation: "SETTINGS_RESTORE_COMMIT",
                idempotencyKey: c.var.idempotencyKey,
              },
              // 同じキーで違う設定か違う確認内容を送った再送を見分ける。
              requestHash: await hashCanonicalJson({ settingsHash, validationHash }),
              now: Date.now(),
            },
            audit: auditContextOf(c),
          },
        );
        return successResponse<SettingsRestoreResult>(c, result.data, result.status);
      },
    );
}

// --------------------------------------------------

/**
 * 検証した設定を、復元のユースケースの入力にする。
 * 公式パッケージの登録の、省いた決め方と値を`null`にする。
 */
function restoreSettingsOf({
  pointPackageRegistration,
  ...settings
}: v.InferOutput<typeof settingsSchema>): RestoreSettings {
  return {
    ...settings,
    ...(pointPackageRegistration === undefined
      ? {}
      : {
          pointPackageRegistration: {
            enabled: pointPackageRegistration.enabled,
            distributionBasis: pointPackageRegistration.distributionBasis ?? null,
            distributionValue: pointPackageRegistration.distributionValue ?? null,
            targets: pointPackageRegistration.targets,
          },
        }),
  };
}
