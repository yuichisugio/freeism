import { sValidator } from "@hono/standard-validator";
import type { Context } from "hono";
import { Hono } from "hono";

import { sha256Hex } from "../../../shared/utils/canonical-json-hash";
import type { IdempotencyOperation } from "../../domain/idempotency/idempotency-result";
import { csvCommitResponseOf, requestHashOf } from "../../usecases/csv-imports/csv-import";
import {
  commitEvaluationCriteriaCsv,
  previewEvaluationCriteriaCsv,
} from "../../usecases/csv-imports/evaluation-criteria-csv";
import {
  commitExchangeRatesCsv,
  previewExchangeRatesCsv,
} from "../../usecases/csv-imports/exchange-rates-csv";
import {
  commitDirectEvaluationsCsv,
  previewDirectEvaluationsCsv,
} from "../../usecases/csv-imports/direct-evaluations-csv";
import { commitExchangesCsv, previewExchangesCsv } from "../../usecases/csv-imports/exchanges-csv";
import {
  commitMonthlyEvaluationSettingsCsv,
  previewMonthlyEvaluationSettingsCsv,
} from "../../usecases/csv-imports/monthly-evaluation-settings-csv";
import { commitTransfersCsv, previewTransfersCsv } from "../../usecases/csv-imports/transfers-csv";
import {
  commitPointPackagesCsv,
  previewPointPackagesCsv,
} from "../../usecases/csv-imports/point-packages-csv";
import type {
  IdempotencyDependencies,
  IdempotentRequest,
} from "../../usecases/idempotency/execute-idempotently";
import type { DirectEvaluationPlanningDependencies } from "../../usecases/direct-evaluations/plan-direct-evaluations";
import type { AccountsConnectionRepository } from "../../usecases/ports/accounts-connection-repository";
import type { AccountsGateway } from "../../usecases/ports/accounts-gateway";
import type { DirectEvaluationRepository } from "../../usecases/ports/direct-evaluation-repository";
import type { EvaluationCriterionRepository } from "../../usecases/ports/evaluation-criterion-repository";
import type { ExchangeRateRepository } from "../../usecases/ports/exchange-rate-repository";
import type { ExchangeRepository } from "../../usecases/ports/exchange-repository";
import type { AuditContext, LogWriter } from "../../usecases/ports/log-writer";
import type { MonthlyEvaluationSettingRepository } from "../../usecases/ports/monthly-evaluation-setting-repository";
import type { PointPackageRepository } from "../../usecases/ports/point-package-repository";
import type { TransferRepository } from "../../usecases/ports/transfer-repository";
import { UsecaseError } from "../../usecases/usecase-error";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { sessionUserOf } from "../auth/authentication-middleware";
import { csvRowErrorOf } from "../csv/csv-errors";
import {
  directEvaluationCsv,
  directEvaluationCsvFields,
} from "../csv/operations/direct-evaluations";
import { evaluationCriterionCsv } from "../csv/operations/evaluation-criteria";
import { exchangeRateCsv } from "../csv/operations/exchange-rates";
import { exchangeCsv } from "../csv/operations/exchanges";
import { monthlyEvaluationSettingCsv } from "../csv/operations/monthly-evaluation-settings";
import { transferCsv } from "../csv/operations/transfers";
import { pointPackageCsv } from "../csv/operations/point-packages";
import { readCsvRows } from "../csv/read-csv-rows";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware";
import {
  csvCommitFormSchema,
  csvPreviewFormSchema,
  csvValidationHook,
  multipartBody,
} from "../middleware/multipart-body-middleware";
import { successResponse } from "../success-response";

/**
 * CSVアップロードの経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 */
export interface CsvImportRouteDependencies {
  createExchangeRateRepository: (env: Env) => ExchangeRateRepository;
  createEvaluationCriterionRepository: (env: Env) => EvaluationCriterionRepository;
  createPointPackageRepository: (env: Env) => PointPackageRepository;
  createExchangeRepository: (env: Env) => ExchangeRepository;
  createTransferRepository: (env: Env) => TransferRepository;
  createAccountsConnectionRepository: (env: Env) => AccountsConnectionRepository;
  createAccountsGateway: (env: Env, logContext: AuditContext) => AccountsGateway;
  createDirectEvaluationRepository: (env: Env) => DirectEvaluationRepository;
  createMonthlyEvaluationSettingRepository: (env: Env) => MonthlyEvaluationSettingRepository;
  createIdempotencyDependencies: (env: Env, logContext: AuditContext) => IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * CSVの検証と確定の経路を作る。
 * 操作ごとにOpenAPIのoperationIdを分けるため、操作の経路を明示的に登録する。
 * ファイルの構文・見出し・値に誤りがあれば、業務の検証をせずに`422 VALIDATION_FAILED`とする。
 * 認証・権限は、ログインした本人と、行ごとの対象の権限とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvアップロードのapi
 * @see ./csv-import-exchange-rates.worker.test.ts
 * @see ./csv-import-evaluation-criteria.worker.test.ts
 * @see ./csv-import-point-packages.worker.test.ts
 * @see ./csv-import-exchanges.worker.test.ts
 * @see ./csv-import-transfers.worker.test.ts
 * @see ./csv-import-direct-evaluations.worker.test.ts
 * @see ./csv-import-monthly-evaluation-settings.worker.test.ts
 */
export function createCsvImportRoutes(dependencies: CsvImportRouteDependencies) {
  const commitDependenciesOf = (env: Env, audit: AuditContext) => ({
    idempotency: dependencies.createIdempotencyDependencies(env, audit),
    logWriter: dependencies.logWriter,
  });
  const monthlyPlanningOf = (env: Env) => ({
    criteria: dependencies.createEvaluationCriterionRepository(env),
    monthlySettings: dependencies.createMonthlyEvaluationSettingRepository(env),
    clock: Date.now,
  });
  const directEvaluationPlanningOf = <E extends V1Env>(
    c: Context<E>,
  ): DirectEvaluationPlanningDependencies => ({
    criteria: dependencies.createEvaluationCriterionRepository(c.env),
    connections: dependencies.createAccountsConnectionRepository(c.env),
    gateway: dependencies.createAccountsGateway(c.env, auditContextOf(c)),
    directEvaluations: dependencies.createDirectEvaluationRepository(c.env),
    monthlySettings: dependencies.createMonthlyEvaluationSettingRepository(c.env),
    clock: Date.now,
  });
  return (
    new Hono<V1Env>()
      // operationId: previewExchangeRatesCsv
      .query(
        "/csv-imports/exchange-rates/preview",
        multipartBody(),
        sValidator("form", csvPreviewFormSchema, csvValidationHook),
        async (c) => {
          const rows = readCsvRows(await bytesOf(c.req.valid("form").file), exchangeRateCsv);
          return successResponse(
            c,
            await previewExchangeRatesCsv(
              { exchangeRates: dependencies.createExchangeRateRepository(c.env) },
              { actorId: sessionUserOf(c).id, rows },
            ),
          );
        },
      )
      // operationId: commitExchangeRatesCsv
      .post(
        "/csv-imports/exchange-rates",
        multipartBody(),
        sValidator("form", csvCommitFormSchema, csvValidationHook),
        requireIdempotencyKey,
        async (c) => {
          const { file, validationHash } = c.req.valid("form");
          const bytes = await bytesOf(file);
          const rows = readCsvRows(bytes, exchangeRateCsv);
          const result = await commitExchangeRatesCsv(
            {
              ...commitDependenciesOf(c.env, auditContextOf(c)),
              exchangeRates: dependencies.createExchangeRateRepository(c.env),
            },
            {
              actorId: sessionUserOf(c).id,
              rows,
              validationHash,
              request: await commitRequestOf(c, "EXCHANGE_RATE_CSV_COMMIT", {
                bytes,
                validationHash,
              }),
              audit: auditContextOf(c),
            },
          );
          return successResponse(c, csvCommitResponseOf(result.data), result.status);
        },
      )
      // operationId: previewEvaluationCriteriaCsv
      .query(
        "/csv-imports/evaluation-criteria/preview",
        multipartBody(),
        sValidator("form", csvPreviewFormSchema, csvValidationHook),
        async (c) => {
          const rows = readCsvRows(await bytesOf(c.req.valid("form").file), evaluationCriterionCsv);
          return successResponse(
            c,
            await previewEvaluationCriteriaCsv(
              { criteria: dependencies.createEvaluationCriterionRepository(c.env) },
              { actorId: sessionUserOf(c).id, rows },
            ),
          );
        },
      )
      // operationId: commitEvaluationCriteriaCsv
      .post(
        "/csv-imports/evaluation-criteria",
        multipartBody(),
        sValidator("form", csvCommitFormSchema, csvValidationHook),
        requireIdempotencyKey,
        async (c) => {
          const { file, validationHash } = c.req.valid("form");
          const bytes = await bytesOf(file);
          const rows = readCsvRows(bytes, evaluationCriterionCsv);
          const result = await commitEvaluationCriteriaCsv(
            {
              ...commitDependenciesOf(c.env, auditContextOf(c)),
              criteria: dependencies.createEvaluationCriterionRepository(c.env),
            },
            {
              actorId: sessionUserOf(c).id,
              rows,
              validationHash,
              request: await commitRequestOf(c, "EVALUATION_CRITERION_CSV_COMMIT", {
                bytes,
                validationHash,
              }),
              audit: auditContextOf(c),
            },
          );
          return successResponse(c, csvCommitResponseOf(result.data), result.status);
        },
      )
      // operationId: previewPointPackagesCsv
      .query(
        "/csv-imports/point-packages/preview",
        multipartBody(),
        sValidator("form", csvPreviewFormSchema, csvValidationHook),
        async (c) => {
          const rows = readCsvRows(await bytesOf(c.req.valid("form").file), pointPackageCsv);
          return successResponse(
            c,
            await previewPointPackagesCsv(
              { pointPackages: dependencies.createPointPackageRepository(c.env) },
              { actorId: sessionUserOf(c).id, rows },
            ),
          );
        },
      )
      // operationId: commitPointPackagesCsv
      .post(
        "/csv-imports/point-packages",
        multipartBody(),
        sValidator("form", csvCommitFormSchema, csvValidationHook),
        requireIdempotencyKey,
        async (c) => {
          const { file, validationHash } = c.req.valid("form");
          const bytes = await bytesOf(file);
          const rows = readCsvRows(bytes, pointPackageCsv);
          const result = await commitPointPackagesCsv(
            {
              ...commitDependenciesOf(c.env, auditContextOf(c)),
              pointPackages: dependencies.createPointPackageRepository(c.env),
            },
            {
              actorId: sessionUserOf(c).id,
              rows,
              validationHash,
              request: await commitRequestOf(c, "POINT_PACKAGE_CSV_COMMIT", {
                bytes,
                validationHash,
              }),
              audit: auditContextOf(c),
            },
          );
          return successResponse(c, csvCommitResponseOf(result.data), result.status);
        },
      )
      // operationId: previewExchangesCsv
      .query(
        "/csv-imports/exchanges/preview",
        multipartBody(),
        sValidator("form", csvPreviewFormSchema, csvValidationHook),
        async (c) => {
          const rows = readCsvRows(await bytesOf(c.req.valid("form").file), exchangeCsv);
          return successResponse(
            c,
            await previewExchangesCsv(
              { exchanges: dependencies.createExchangeRepository(c.env) },
              { userId: sessionUserOf(c).id, rows },
            ),
          );
        },
      )
      // operationId: commitExchangesCsv
      .post(
        "/csv-imports/exchanges",
        multipartBody(),
        sValidator("form", csvCommitFormSchema, csvValidationHook),
        requireIdempotencyKey,
        async (c) => {
          const { file, validationHash } = c.req.valid("form");
          const bytes = await bytesOf(file);
          const rows = readCsvRows(bytes, exchangeCsv);
          const result = await commitExchangesCsv(
            {
              ...commitDependenciesOf(c.env, auditContextOf(c)),
              exchanges: dependencies.createExchangeRepository(c.env),
              clock: Date.now,
            },
            {
              userId: sessionUserOf(c).id,
              rows,
              validationHash,
              request: await commitRequestOf(c, "EXCHANGE_CSV_COMMIT", { bytes, validationHash }),
              audit: { environment: c.env.APP_ENV, requestId: c.var.requestId },
            },
          );
          return successResponse(c, csvCommitResponseOf(result.data), result.status);
        },
      )
      // operationId: previewTransfersCsv
      .query(
        "/csv-imports/transfers/preview",
        multipartBody(),
        sValidator("form", csvPreviewFormSchema, csvValidationHook),
        async (c) => {
          const rows = readCsvRows(await bytesOf(c.req.valid("form").file), transferCsv);
          return successResponse(
            c,
            await previewTransfersCsv(
              { transfers: dependencies.createTransferRepository(c.env) },
              { senderId: sessionUserOf(c).id, rows },
            ),
          );
        },
      )
      // operationId: commitTransfersCsv
      .post(
        "/csv-imports/transfers",
        multipartBody(),
        sValidator("form", csvCommitFormSchema, csvValidationHook),
        requireIdempotencyKey,
        async (c) => {
          const { file, validationHash } = c.req.valid("form");
          const bytes = await bytesOf(file);
          const rows = readCsvRows(bytes, transferCsv);
          const result = await commitTransfersCsv(
            {
              ...commitDependenciesOf(c.env, auditContextOf(c)),
              transfers: dependencies.createTransferRepository(c.env),
              clock: Date.now,
            },
            {
              senderId: sessionUserOf(c).id,
              rows,
              validationHash,
              request: await commitRequestOf(c, "TRANSFER_CSV_COMMIT", { bytes, validationHash }),
              audit: { environment: c.env.APP_ENV, requestId: c.var.requestId },
            },
          );
          return successResponse(c, csvCommitResponseOf(result.data), result.status);
        },
      )
      // operationId: previewDirectEvaluationsCsv
      .query(
        "/csv-imports/direct-evaluations/preview",
        multipartBody(),
        sValidator("form", csvPreviewFormSchema, csvValidationHook),
        async (c) => {
          const rows = readCsvRows(await bytesOf(c.req.valid("form").file), directEvaluationCsv);
          const preview = await previewDirectEvaluationsCsv(directEvaluationPlanningOf(c), {
            actorId: sessionUserOf(c).id,
            rows,
          }).catch((error: unknown) => rethrowAsCsvRows(error, rows));
          return successResponse(c, preview);
        },
      )
      // operationId: commitDirectEvaluationsCsv
      .post(
        "/csv-imports/direct-evaluations",
        multipartBody(),
        sValidator("form", csvCommitFormSchema, csvValidationHook),
        requireIdempotencyKey,
        async (c) => {
          const { file, validationHash } = c.req.valid("form");
          const bytes = await bytesOf(file);
          const rows = readCsvRows(bytes, directEvaluationCsv);
          const result = await commitDirectEvaluationsCsv(
            {
              ...directEvaluationPlanningOf(c),
              ...commitDependenciesOf(c.env, auditContextOf(c)),
              directEvaluations: dependencies.createDirectEvaluationRepository(c.env),
            },
            {
              actorId: sessionUserOf(c).id,
              rows,
              validationHash,
              request: await commitRequestOf(c, "DIRECT_EVALUATION_CSV_COMMIT", {
                bytes,
                validationHash,
              }),
              audit: { environment: c.env.APP_ENV, requestId: c.var.requestId },
            },
          ).catch((error: unknown) => rethrowAsCsvRows(error, rows));
          return successResponse(c, csvCommitResponseOf(result.data), result.status);
        },
      )
      // operationId: previewMonthlyEvaluationSettingsCsv
      .query(
        "/csv-imports/monthly-evaluation-settings/preview",
        multipartBody(),
        sValidator("form", csvPreviewFormSchema, csvValidationHook),
        async (c) => {
          const rows = readCsvRows(
            await bytesOf(c.req.valid("form").file),
            monthlyEvaluationSettingCsv,
          );
          return successResponse(
            c,
            await previewMonthlyEvaluationSettingsCsv(monthlyPlanningOf(c.env), {
              actorId: sessionUserOf(c).id,
              rows,
            }),
          );
        },
      )
      // operationId: commitMonthlyEvaluationSettingsCsv
      .post(
        "/csv-imports/monthly-evaluation-settings",
        multipartBody(),
        sValidator("form", csvCommitFormSchema, csvValidationHook),
        requireIdempotencyKey,
        async (c) => {
          const { file, validationHash } = c.req.valid("form");
          const bytes = await bytesOf(file);
          const rows = readCsvRows(bytes, monthlyEvaluationSettingCsv);
          const result = await commitMonthlyEvaluationSettingsCsv(
            {
              ...commitDependenciesOf(c.env, auditContextOf(c)),
              ...monthlyPlanningOf(c.env),
            },
            {
              actorId: sessionUserOf(c).id,
              rows,
              validationHash,
              request: await commitRequestOf(c, "MONTHLY_EVALUATION_SETTING_CSV_COMMIT", {
                bytes,
                validationHash,
              }),
              audit: { environment: c.env.APP_ENV, requestId: c.var.requestId },
            },
          );
          return successResponse(c, csvCommitResponseOf(result.data), result.status);
        },
      )
  );
}

// --------------------------------------------------

/**
 * フォームのCSVファイルの内容を、バイト列で読む。
 */
async function bytesOf(file: File): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await file.arrayBuffer());
}

/**
 * CSVの確定の、冪等に実行する要求を作る。
 * 同じキーで違うファイルか違う確認内容を送った再送を見分けるため、要求内容はファイルのSHA-256と`validationHash`から求める。
 */
async function commitRequestOf(
  c: Context<V1Env & { Variables: { idempotencyKey: string } }>,
  operation: IdempotencyOperation,
  { bytes, validationHash }: { bytes: Uint8Array<ArrayBuffer>; validationHash: string },
): Promise<IdempotentRequest> {
  return {
    scope: {
      owner: { userId: sessionUserOf(c).id },
      operation,
      idempotencyKey: c.var.idempotencyKey,
    },
    requestHash: await requestHashOf({ fileSha256: await sha256Hex(bytes), validationHash }),
    now: Date.now(),
  };
}

/**
 * 直接評価のユースケースの件ごとの失敗（`entries.<位置>.<項目>`）を、CSVの行番号と列名の失敗にして投げ直す。
 */
function rethrowAsCsvRows(error: unknown, rows: readonly { row: number }[]): never {
  if (error instanceof UsecaseError) throw csvRowErrorOf(error, rows, directEvaluationCsvFields);
  throw error;
}
