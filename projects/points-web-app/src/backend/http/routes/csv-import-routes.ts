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
  commitPointPackagesCsv,
  previewPointPackagesCsv,
} from "../../usecases/csv-imports/point-packages-csv";
import type {
  IdempotencyDependencies,
  IdempotentRequest,
} from "../../usecases/idempotency/execute-idempotently";
import type { EvaluationCriterionRepository } from "../../usecases/ports/evaluation-criterion-repository";
import type { ExchangeRateRepository } from "../../usecases/ports/exchange-rate-repository";
import type { AuditContext, LogWriter } from "../../usecases/ports/log-writer";
import type { PointPackageRepository } from "../../usecases/ports/point-package-repository";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { sessionUserOf } from "../auth/authentication-middleware";
import { evaluationCriterionCsv } from "../csv/operations/evaluation-criteria";
import { exchangeRateCsv } from "../csv/operations/exchange-rates";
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
 */
export function createCsvImportRoutes(dependencies: CsvImportRouteDependencies) {
  const commitDependenciesOf = (env: Env, audit: AuditContext) => ({
    idempotency: dependencies.createIdempotencyDependencies(env, audit),
    logWriter: dependencies.logWriter,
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
