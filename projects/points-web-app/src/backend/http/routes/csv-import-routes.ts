import type { Context } from "hono";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import {
  type CsvChangeCommit,
  csvChangeCommitBodySchema,
  type DirectEvaluationCsvPreview,
  directEvaluationCsvPreviewBodySchema,
  type EvaluationCriterionCsvPreview,
  evaluationCriterionCsvPreviewBodySchema,
  type ExchangeCsvPreview,
  exchangeCsvPreviewBodySchema,
  type ExchangeRateCsvPreview,
  exchangeRateCsvPreviewBodySchema,
  type LedgerCsvCommit,
  ledgerCsvCommitBodySchema,
  type MonthlyEvaluationSettingCsvPreview,
  monthlyEvaluationSettingCsvPreviewBodySchema,
  type PointPackageCsvPreview,
  pointPackageCsvPreviewBodySchema,
  type TransferCsvPreview,
  transferCsvPreviewBodySchema,
} from "../../../shared/contracts/csv-import";
import { sha256Hex } from "../../../shared/utils/canonical-json-hash";
import type { IdempotencyOperation } from "../../domain/idempotency/idempotency-result";
import {
  csvCommitResponseOf,
  type CsvRow,
  requestHashOf,
} from "../../usecases/csv-imports/csv-import";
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
import { assertScopes, requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { csvRowErrorOf } from "../csv/csv-errors";
import {
  directEvaluationCsv,
  directEvaluationColumnOf,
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
import {
  ACCOUNTS_DEPENDENCY_PROBLEMS,
  jsonResponse,
  problemResponses,
  requestValidator,
} from "../openapi";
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
 * CSVの検証の失敗の応答。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
const csvPreviewProblems = problemResponses({
  400: "Malformed request",
  403: "Insufficient scope, permission denied, account closed, or request origin rejected",
  422: "Validation failed for the form, the file, or rows",
});

/**
 * CSVの確定の失敗の応答。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 */
const csvCommitProblems = problemResponses({
  400: "Malformed request or Idempotency-Key required",
  403: "Insufficient scope, permission denied, account closed, or request origin rejected",
  409: "Confirmation changed, an operation-specific failure of a row, or Idempotency-Key reused",
  422: "Validation failed for the form, the file, or rows",
});

/**
 * CSVの検証と確定の経路を作る。
 * 操作ごとにOpenAPIのoperationIdを分けるため、操作の経路を明示的に登録する。
 * ファイルの構文・見出し・値に誤りがあれば、業務の検証をせずに`422 VALIDATION_FAILED`とする。
 * 認証・権限は、ログインした本人と、行ごとの対象の権限とする。
 * OAuth認証のscopeは操作ごとに決め、評価軸・パッケージで更新・削除の行を含むときは、本文の検証のあとに`points:admin`も求める。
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
  ): DirectEvaluationPlanningDependencies & { directEvaluations: DirectEvaluationRepository } => ({
    criteria: dependencies.createEvaluationCriterionRepository(c.env),
    connections: dependencies.createAccountsConnectionRepository(c.env),
    gateway: dependencies.createAccountsGateway(c.env, auditContextOf(c)),
    directEvaluations: dependencies.createDirectEvaluationRepository(c.env),
    monthlySettings: dependencies.createMonthlyEvaluationSettingRepository(c.env),
    clock: Date.now,
  });
  return new Hono<V1Env>()
    .query(
      "/csv-imports/exchange-rates/preview",
      describeRoute({
        operationId: "previewExchangeRatesCsv",
        summary: "Preview an exchange rates CSV import",
        responses: {
          200: jsonResponse("The validated rows to confirm", exchangeRateCsvPreviewBodySchema),
          ...csvPreviewProblems,
        },
      }),
      requireScope("points:admin"),
      multipartBody(),
      requestValidator("form", csvPreviewFormSchema, csvValidationHook),
      async (c) => {
        const rows = readCsvRows(await bytesOf(c.req.valid("form").file), exchangeRateCsv);
        return successResponse<ExchangeRateCsvPreview>(
          c,
          await previewExchangeRatesCsv(
            { exchangeRates: dependencies.createExchangeRateRepository(c.env) },
            { actorId: sessionUserOf(c).id, rows },
          ),
        );
      },
    )
    .post(
      "/csv-imports/exchange-rates",
      describeRoute({
        operationId: "commitExchangeRatesCsv",
        summary: "Commit an exchange rates CSV import",
        responses: {
          200: jsonResponse("The committed rows", csvChangeCommitBodySchema),
          ...csvCommitProblems,
        },
      }),
      requireScope("points:admin"),
      multipartBody(),
      requestValidator("form", csvCommitFormSchema, csvValidationHook),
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
        return successResponse<CsvChangeCommit>(c, csvCommitResponseOf(result.data), result.status);
      },
    )
    .query(
      "/csv-imports/evaluation-criteria/preview",
      describeRoute({
        operationId: "previewEvaluationCriteriaCsv",
        summary: "Preview an evaluation criteria CSV import",
        responses: {
          200: jsonResponse(
            "The validated rows to confirm",
            evaluationCriterionCsvPreviewBodySchema,
          ),
          ...csvPreviewProblems,
        },
      }),
      requireScope("points:edit"),
      multipartBody(),
      requestValidator("form", csvPreviewFormSchema, csvValidationHook),
      async (c) => {
        const rows = readCsvRows(await bytesOf(c.req.valid("form").file), evaluationCriterionCsv);
        assertAdminScopeForChanges(c, rows);
        return successResponse<EvaluationCriterionCsvPreview>(
          c,
          await previewEvaluationCriteriaCsv(
            { criteria: dependencies.createEvaluationCriterionRepository(c.env) },
            { actorId: sessionUserOf(c).id, rows },
          ),
        );
      },
    )
    .post(
      "/csv-imports/evaluation-criteria",
      describeRoute({
        operationId: "commitEvaluationCriteriaCsv",
        summary: "Commit an evaluation criteria CSV import",
        responses: {
          200: jsonResponse("The committed rows", csvChangeCommitBodySchema),
          ...csvCommitProblems,
        },
      }),
      requireScope("points:edit"),
      multipartBody(),
      requestValidator("form", csvCommitFormSchema, csvValidationHook),
      requireIdempotencyKey,
      async (c) => {
        const { file, validationHash } = c.req.valid("form");
        const bytes = await bytesOf(file);
        const rows = readCsvRows(bytes, evaluationCriterionCsv);
        assertAdminScopeForChanges(c, rows);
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
        return successResponse<CsvChangeCommit>(c, csvCommitResponseOf(result.data), result.status);
      },
    )
    .query(
      "/csv-imports/point-packages/preview",
      describeRoute({
        operationId: "previewPointPackagesCsv",
        summary: "Preview a point packages CSV import",
        responses: {
          200: jsonResponse("The validated rows to confirm", pointPackageCsvPreviewBodySchema),
          ...csvPreviewProblems,
        },
      }),
      requireScope("points:edit"),
      multipartBody(),
      requestValidator("form", csvPreviewFormSchema, csvValidationHook),
      async (c) => {
        const rows = readCsvRows(await bytesOf(c.req.valid("form").file), pointPackageCsv);
        assertAdminScopeForChanges(c, rows);
        return successResponse<PointPackageCsvPreview>(
          c,
          await previewPointPackagesCsv(
            { pointPackages: dependencies.createPointPackageRepository(c.env) },
            { actorId: sessionUserOf(c).id, rows },
          ),
        );
      },
    )
    .post(
      "/csv-imports/point-packages",
      describeRoute({
        operationId: "commitPointPackagesCsv",
        summary: "Commit a point packages CSV import",
        responses: {
          200: jsonResponse("The committed rows", csvChangeCommitBodySchema),
          ...csvCommitProblems,
        },
      }),
      requireScope("points:edit"),
      multipartBody(),
      requestValidator("form", csvCommitFormSchema, csvValidationHook),
      requireIdempotencyKey,
      async (c) => {
        const { file, validationHash } = c.req.valid("form");
        const bytes = await bytesOf(file);
        const rows = readCsvRows(bytes, pointPackageCsv);
        assertAdminScopeForChanges(c, rows);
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
        return successResponse<CsvChangeCommit>(c, csvCommitResponseOf(result.data), result.status);
      },
    )
    .query(
      "/csv-imports/exchanges/preview",
      describeRoute({
        operationId: "previewExchangesCsv",
        summary: "Preview an exchanges CSV import",
        responses: {
          200: jsonResponse("The validated rows to confirm", exchangeCsvPreviewBodySchema),
          ...csvPreviewProblems,
        },
      }),
      requireScope("points:edit"),
      multipartBody(),
      requestValidator("form", csvPreviewFormSchema, csvValidationHook),
      async (c) => {
        const rows = readCsvRows(await bytesOf(c.req.valid("form").file), exchangeCsv);
        return successResponse<ExchangeCsvPreview>(
          c,
          await previewExchangesCsv(
            { exchanges: dependencies.createExchangeRepository(c.env) },
            { userId: sessionUserOf(c).id, rows },
          ),
        );
      },
    )
    .post(
      "/csv-imports/exchanges",
      describeRoute({
        operationId: "commitExchangesCsv",
        summary: "Commit an exchanges CSV import",
        responses: {
          200: jsonResponse("The progress and committed rows", ledgerCsvCommitBodySchema),
          ...csvCommitProblems,
        },
      }),
      requireScope("points:edit"),
      multipartBody(),
      requestValidator("form", csvCommitFormSchema, csvValidationHook),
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
            audit: auditContextOf(c),
          },
        );
        return successResponse<LedgerCsvCommit>(c, csvCommitResponseOf(result.data), result.status);
      },
    )
    .query(
      "/csv-imports/transfers/preview",
      describeRoute({
        operationId: "previewTransfersCsv",
        summary: "Preview a transfers CSV import",
        responses: {
          200: jsonResponse("The validated rows to confirm", transferCsvPreviewBodySchema),
          ...csvPreviewProblems,
        },
      }),
      requireScope("points:edit"),
      multipartBody(),
      requestValidator("form", csvPreviewFormSchema, csvValidationHook),
      async (c) => {
        const rows = readCsvRows(await bytesOf(c.req.valid("form").file), transferCsv);
        return successResponse<TransferCsvPreview>(
          c,
          await previewTransfersCsv(
            { transfers: dependencies.createTransferRepository(c.env) },
            { senderId: sessionUserOf(c).id, rows },
          ),
        );
      },
    )
    .post(
      "/csv-imports/transfers",
      describeRoute({
        operationId: "commitTransfersCsv",
        summary: "Commit a transfers CSV import",
        responses: {
          200: jsonResponse("The progress and committed rows", ledgerCsvCommitBodySchema),
          ...csvCommitProblems,
        },
      }),
      requireScope("points:edit"),
      multipartBody(),
      requestValidator("form", csvCommitFormSchema, csvValidationHook),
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
            audit: auditContextOf(c),
          },
        );
        return successResponse<LedgerCsvCommit>(c, csvCommitResponseOf(result.data), result.status);
      },
    )
    .query(
      "/csv-imports/direct-evaluations/preview",
      describeRoute({
        operationId: "previewDirectEvaluationsCsv",
        summary: "Preview a direct evaluations CSV import",
        responses: {
          200: jsonResponse("The validated rows to confirm", directEvaluationCsvPreviewBodySchema),
          ...csvPreviewProblems,
          ...problemResponses(ACCOUNTS_DEPENDENCY_PROBLEMS),
        },
      }),
      requireScope("points:admin"),
      multipartBody(),
      requestValidator("form", csvPreviewFormSchema, csvValidationHook),
      async (c) => {
        const rows = readCsvRows(await bytesOf(c.req.valid("form").file), directEvaluationCsv);
        const preview = await previewDirectEvaluationsCsv(directEvaluationPlanningOf(c), {
          actorId: sessionUserOf(c).id,
          rows,
        }).catch((error: unknown) => rethrowAsCsvRows(error, rows));
        return successResponse<DirectEvaluationCsvPreview>(c, preview);
      },
    )
    .post(
      "/csv-imports/direct-evaluations",
      describeRoute({
        operationId: "commitDirectEvaluationsCsv",
        summary: "Commit a direct evaluations CSV import",
        responses: {
          200: jsonResponse("The progress and committed rows", ledgerCsvCommitBodySchema),
          ...csvCommitProblems,
          ...problemResponses(ACCOUNTS_DEPENDENCY_PROBLEMS),
        },
      }),
      requireScope("points:admin"),
      multipartBody(),
      requestValidator("form", csvCommitFormSchema, csvValidationHook),
      requireIdempotencyKey,
      async (c) => {
        const { file, validationHash } = c.req.valid("form");
        const bytes = await bytesOf(file);
        const rows = readCsvRows(bytes, directEvaluationCsv);
        const result = await commitDirectEvaluationsCsv(
          {
            ...directEvaluationPlanningOf(c),
            ...commitDependenciesOf(c.env, auditContextOf(c)),
          },
          {
            actorId: sessionUserOf(c).id,
            rows,
            validationHash,
            request: await commitRequestOf(c, "DIRECT_EVALUATION_CSV_COMMIT", {
              bytes,
              validationHash,
            }),
            audit: auditContextOf(c),
          },
        ).catch((error: unknown) => rethrowAsCsvRows(error, rows));
        return successResponse<LedgerCsvCommit>(c, csvCommitResponseOf(result.data), result.status);
      },
    )
    .query(
      "/csv-imports/monthly-evaluation-settings/preview",
      describeRoute({
        operationId: "previewMonthlyEvaluationSettingsCsv",
        summary: "Preview a monthly evaluation settings CSV import",
        responses: {
          200: jsonResponse(
            "The validated rows to confirm",
            monthlyEvaluationSettingCsvPreviewBodySchema,
          ),
          ...csvPreviewProblems,
        },
      }),
      requireScope("points:admin"),
      multipartBody(),
      requestValidator("form", csvPreviewFormSchema, csvValidationHook),
      async (c) => {
        const rows = readCsvRows(
          await bytesOf(c.req.valid("form").file),
          monthlyEvaluationSettingCsv,
        );
        return successResponse<MonthlyEvaluationSettingCsvPreview>(
          c,
          await previewMonthlyEvaluationSettingsCsv(monthlyPlanningOf(c.env), {
            actorId: sessionUserOf(c).id,
            rows,
          }),
        );
      },
    )
    .post(
      "/csv-imports/monthly-evaluation-settings",
      describeRoute({
        operationId: "commitMonthlyEvaluationSettingsCsv",
        summary: "Commit a monthly evaluation settings CSV import",
        responses: {
          200: jsonResponse("The progress and committed rows", ledgerCsvCommitBodySchema),
          ...csvCommitProblems,
        },
      }),
      requireScope("points:admin"),
      multipartBody(),
      requestValidator("form", csvCommitFormSchema, csvValidationHook),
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
            audit: auditContextOf(c),
          },
        );
        return successResponse<LedgerCsvCommit>(c, csvCommitResponseOf(result.data), result.status);
      },
    );
}

// --------------------------------------------------

/**
 * 評価軸・パッケージのCSVで、更新・削除の行を含めば、OAuth認証に`points:admin`も求める。
 * 作成の行だけなら、経路の`points:edit`で足りる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 * @see ../auth/route-scopes.worker.test.ts
 */
function assertAdminScopeForChanges<E extends V1Env>(
  c: Context<E>,
  rows: readonly CsvRow<{ operation: string }>[],
): void {
  if (rows.some(({ input }) => input.operation !== "CREATE")) assertScopes(c, "points:admin");
}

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
  if (error instanceof UsecaseError) throw csvRowErrorOf(error, rows, directEvaluationColumnOf);
  throw error;
}
