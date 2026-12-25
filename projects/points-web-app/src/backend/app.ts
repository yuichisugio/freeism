import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";

import { createApiApp } from "./http/api-app";
import type { V1Env } from "./http/api-env";
import { createAccountClosureRoutes } from "./http/routes/account-closure-routes";
import { createAccountsConnectionRoutes } from "./http/routes/accounts-connection-routes";
import { createAnnouncementRoutes } from "./http/routes/announcement-routes";
import { createAutoDistributionSettingRoutes } from "./http/routes/auto-distribution-setting-routes";
import { createClaimRoutes } from "./http/routes/claim-routes";
import { createCsvImportRoutes } from "./http/routes/csv-import-routes";
import { createDataExportRoutes } from "./http/routes/data-export-routes";
import { createDirectEvaluationRoutes } from "./http/routes/direct-evaluation-routes";
import { createEvaluationCriterionAdminRoutes } from "./http/routes/evaluation-criterion-admin-routes";
import {
  createEvaluationCriterionRoutes,
  type EvaluationCriterionRouteDependencies,
} from "./http/routes/evaluation-criterion-routes";
import { createEvaluationResultRoutes } from "./http/routes/evaluation-result-routes";
import { createExchangeRateRoutes } from "./http/routes/exchange-rate-routes";
import { createExchangeRoutes } from "./http/routes/exchange-routes";
import { createMonthlyEvaluationSettingRoutes } from "./http/routes/monthly-evaluation-setting-routes";
import { createNotificationRoutes } from "./http/routes/notification-routes";
import { createOAuthClientAdminRoutes } from "./http/routes/oauth-client-admin-routes";
import { createOAuthConsentRoutes } from "./http/routes/oauth-consent-routes";
import {
  createOAuthClientRoutes,
  type OAuthClientRouteDependencies,
} from "./http/routes/oauth-client-routes";
import { createPointAccountRoutes } from "./http/routes/point-account-routes";
import { createPointPackageAdminRoutes } from "./http/routes/point-package-admin-routes";
import {
  createPointPackageRoutes,
  type PointPackageRouteDependencies,
} from "./http/routes/point-package-routes";
import { createPointHistoryRoutes } from "./http/routes/point-history-routes";
import { createSearchRoutes } from "./http/routes/search-routes";
import { createSettingsRestoreRoutes } from "./http/routes/settings-restore-routes";
import { createSettlementRoutes } from "./http/routes/settlement-routes";
import { createTransferRoutes } from "./http/routes/transfer-routes";
import { createUserProfileRoutes } from "./http/routes/user-profile-routes";
import { createHttpAccountsGateway } from "./infrastructure/accounts/http-accounts-gateway";
import { getAuth } from "./infrastructure/auth/auth";
import { verifyOAuthQuery } from "./infrastructure/auth/oauth-query";
import { d1CallBudgetOf } from "./infrastructure/db/counting-d1-database";
import { BatchedDpopReplayStore } from "./infrastructure/auth/batched-dpop-replay-store";
import { BetterAuthOAuthClientRegistry } from "./infrastructure/auth/better-auth-oauth-client-registry";
import { BetterAuthTargetAdminRepository } from "./infrastructure/auth/better-auth-target-admin-repository";
import { D1AccountsConnectionRepository } from "./infrastructure/db/repositories/d1-accounts-connection-repository";
import { D1AccountsLinkRepository } from "./infrastructure/db/repositories/d1-accounts-link-repository";
import { D1AnnouncementRepository } from "./infrastructure/db/repositories/d1-announcement-repository";
import { D1AuthVerificationRepository } from "./infrastructure/db/repositories/d1-auth-verification-repository";
import { D1AutoDistributionSettingRepository } from "./infrastructure/db/repositories/d1-auto-distribution-setting-repository";
import { D1ClaimRepository } from "./infrastructure/db/repositories/d1-claim-repository";
import { D1DataExportRepository } from "./infrastructure/db/repositories/d1-data-export-repository";
import { D1DirectEvaluationRepository } from "./infrastructure/db/repositories/d1-direct-evaluation-repository";
import { D1EvaluationCriterionRepository } from "./infrastructure/db/repositories/d1-evaluation-criterion-repository";
import { D1EvaluationResultRepository } from "./infrastructure/db/repositories/d1-evaluation-result-repository";
import { D1ExchangeRepository } from "./infrastructure/db/repositories/d1-exchange-repository";
import { D1ExchangeRateRepository } from "./infrastructure/db/repositories/d1-exchange-rate-repository";
import { D1IdempotencyResultRepository } from "./infrastructure/db/repositories/d1-idempotency-result-repository";
import { D1MonthlyEvaluationSettingRepository } from "./infrastructure/db/repositories/d1-monthly-evaluation-setting-repository";
import { D1NotificationRepository } from "./infrastructure/db/repositories/d1-notification-repository";
import { D1OAuthClientRepository } from "./infrastructure/db/repositories/d1-oauth-client-repository";
import { D1PointAccountRepository } from "./infrastructure/db/repositories/d1-point-account-repository";
import { D1PointHistoryRepository } from "./infrastructure/db/repositories/d1-point-history-repository";
import { D1PointPackageRepository } from "./infrastructure/db/repositories/d1-point-package-repository";
import { D1ProfileSectionRepository } from "./infrastructure/db/repositories/d1-profile-section-repository";
import { D1SearchRepository } from "./infrastructure/db/repositories/d1-search-repository";
import { D1SettingsRestoreRepository } from "./infrastructure/db/repositories/d1-settings-restore-repository";
import { D1SettlementRepository } from "./infrastructure/db/repositories/d1-settlement-repository";
import { D1TransferRepository } from "./infrastructure/db/repositories/d1-transfer-repository";
import { D1UserRepository } from "./infrastructure/db/repositories/d1-user-repository";
import {
  createFollowUpContinuation,
  createIdempotencyDependencies,
} from "./infrastructure/idempotency-dependencies";
import { structuredLogWriter } from "./infrastructure/observability/structured-log-writer";
import { deleteExpiredRecords } from "./usecases/delete-expired-records";
import { continueAllCorrectionTriggers } from "./usecases/corrections/continue-correction-triggers";
import { continueAllFollowUps } from "./usecases/distribution/continue-follow-ups";

/**
 * 日次Cronの1回の削除の文で、表ごとに消す期限切れの行の上限件数。
 */
const DAILY_DELETION_LIMIT = 1_000;

/**
 * 日次Cronで、期限切れの行の削除を繰り返してよいD1の呼び出しの回数。
 * 1回の実行の上限（40回）の残りを、訂正の契機と分配の続きに使う。
 */
const DAILY_DELETION_D1_CALL_LIMIT = 20;

/**
 * Points APIのHonoアプリを組み立てる。
 * Points独自のAPIの経路は、各機能の段階で`/api/v1`へ加える。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#各領域の役割と依存関係
 */
export function createApp() {
  const createUserRepository = (env: Env) => new D1UserRepository(drizzle(env.DB));
  const createPointAccountRepository = (env: Env) => new D1PointAccountRepository(drizzle(env.DB));
  const createNotificationRepository = (env: Env) => new D1NotificationRepository(drizzle(env.DB));
  const createPointHistoryRepository = (env: Env) => new D1PointHistoryRepository(drizzle(env.DB));
  const evaluationCriterionDependencies: EvaluationCriterionRouteDependencies = {
    createEvaluationCriterionRepository: (env) =>
      new D1EvaluationCriterionRepository(drizzle(env.DB)),
    createTargetAdminRepository: (env) =>
      new BetterAuthTargetAdminRepository(drizzle(env.DB), getAuth(env)),
    createUserRepository,
    createMonthlyEvaluationSettingRepository: (env) =>
      new D1MonthlyEvaluationSettingRepository(drizzle(env.DB)),
    createNotificationRepository,
    createIdempotencyDependencies,
    logWriter: structuredLogWriter,
  };
  const pointPackageDependencies: PointPackageRouteDependencies = {
    ...evaluationCriterionDependencies,
    createPointPackageRepository: (env) => new D1PointPackageRepository(drizzle(env.DB)),
  };
  const oauthClientDependencies: OAuthClientRouteDependencies = {
    createOAuthClientRepository: (env) => new D1OAuthClientRepository(drizzle(env.DB)),
    createOAuthClientRegistry: (env, headers) =>
      new BetterAuthOAuthClientRegistry(getAuth(env), headers),
    createTargetAdminRepository: evaluationCriterionDependencies.createTargetAdminRepository,
    createNotificationRepository,
    logWriter: structuredLogWriter,
  };
  const v1Routes = new Hono<V1Env>()
    .route(
      "/",
      createAccountClosureRoutes({
        createUserRepository,
        createPointAccountRepository,
        logWriter: structuredLogWriter,
      }),
    )
    .route(
      "/",
      createUserProfileRoutes({
        createUserRepository,
        createProfileSectionRepository: (env) => new D1ProfileSectionRepository(drizzle(env.DB)),
      }),
    )
    .route("/", createPointAccountRoutes({ createUserRepository, createPointAccountRepository }))
    .route("/", createPointHistoryRoutes({ createUserRepository, createPointHistoryRepository }))
    .route(
      "/",
      createSearchRoutes({
        createSearchRepository: (env) => new D1SearchRepository(drizzle(env.DB)),
      }),
    )
    .route("/", createEvaluationCriterionRoutes(evaluationCriterionDependencies))
    .route("/", createEvaluationCriterionAdminRoutes(evaluationCriterionDependencies))
    .route(
      "/",
      createEvaluationResultRoutes({
        ...evaluationCriterionDependencies,
        createEvaluationResultRepository: (env) =>
          new D1EvaluationResultRepository(drizzle(env.DB)),
      }),
    )
    .route("/", createMonthlyEvaluationSettingRoutes(evaluationCriterionDependencies))
    .route("/", createPointPackageRoutes(pointPackageDependencies))
    .route("/", createPointPackageAdminRoutes(pointPackageDependencies))
    .route(
      "/",
      createAutoDistributionSettingRoutes({
        createAutoDistributionSettingRepository: (env) =>
          new D1AutoDistributionSettingRepository(drizzle(env.DB)),
        createPointPackageRepository: pointPackageDependencies.createPointPackageRepository,
        logWriter: structuredLogWriter,
      }),
    )
    .route(
      "/",
      createExchangeRateRoutes({
        createExchangeRateRepository: (env) => new D1ExchangeRateRepository(drizzle(env.DB)),
        logWriter: structuredLogWriter,
      }),
    )
    .route(
      "/",
      createCsvImportRoutes({
        createExchangeRateRepository: (env) => new D1ExchangeRateRepository(drizzle(env.DB)),
        createEvaluationCriterionRepository:
          evaluationCriterionDependencies.createEvaluationCriterionRepository,
        createPointPackageRepository: pointPackageDependencies.createPointPackageRepository,
        createExchangeRepository: (env) => new D1ExchangeRepository(drizzle(env.DB)),
        createTransferRepository: (env) => new D1TransferRepository(drizzle(env.DB)),
        createAccountsConnectionRepository: (env) =>
          new D1AccountsConnectionRepository(drizzle(env.DB)),
        createAccountsGateway: (env, logContext) =>
          createHttpAccountsGateway(env, { logWriter: structuredLogWriter, logContext }),
        createDirectEvaluationRepository: (env) =>
          new D1DirectEvaluationRepository(drizzle(env.DB)),
        createMonthlyEvaluationSettingRepository: (env) =>
          new D1MonthlyEvaluationSettingRepository(drizzle(env.DB)),
        createIdempotencyDependencies,
        logWriter: structuredLogWriter,
      }),
    )
    .route(
      "/",
      createExchangeRoutes({
        createExchangeRepository: (env) => new D1ExchangeRepository(drizzle(env.DB)),
        createIdempotencyDependencies,
        logWriter: structuredLogWriter,
      }),
    )
    .route(
      "/",
      createSettlementRoutes({
        createSettlementRepository: (env) => new D1SettlementRepository(drizzle(env.DB)),
        createDpopReplayStore: (env) => new BatchedDpopReplayStore(drizzle(env.DB)),
        createIdempotencyDependencies,
        logWriter: structuredLogWriter,
      }),
    )
    .route(
      "/",
      createTransferRoutes({
        createTransferRepository: (env) => new D1TransferRepository(drizzle(env.DB)),
        createIdempotencyDependencies,
        logWriter: structuredLogWriter,
      }),
    )
    .route(
      "/",
      createAccountsConnectionRoutes({
        createAccountsConnectionRepository: (env) =>
          new D1AccountsConnectionRepository(drizzle(env.DB)),
        createUserRepository,
        createAccountsGateway: (env, logContext) =>
          createHttpAccountsGateway(env, { logWriter: structuredLogWriter, logContext }),
        logWriter: structuredLogWriter,
      }),
    )
    .route(
      "/",
      createDirectEvaluationRoutes({
        ...evaluationCriterionDependencies,
        createAccountsConnectionRepository: (env) =>
          new D1AccountsConnectionRepository(drizzle(env.DB)),
        createAccountsGateway: (env, logContext) =>
          createHttpAccountsGateway(env, { logWriter: structuredLogWriter, logContext }),
        createDirectEvaluationRepository: (env) =>
          new D1DirectEvaluationRepository(drizzle(env.DB)),
      }),
    )
    .route(
      "/",
      createClaimRoutes({
        createAccountsLinkRepository: (env) => new D1AccountsLinkRepository(drizzle(env.DB)),
        createAccountsConnectionRepository: (env) =>
          new D1AccountsConnectionRepository(drizzle(env.DB)),
        createAccountsGateway: (env, logContext) =>
          createHttpAccountsGateway(env, { logWriter: structuredLogWriter, logContext }),
        createClaimRepository: (env) => new D1ClaimRepository(drizzle(env.DB)),
        createIdempotencyDependencies,
        logWriter: structuredLogWriter,
      }),
    )
    .route("/", createNotificationRoutes({ createNotificationRepository }))
    .route("/", createOAuthClientRoutes(oauthClientDependencies))
    .route("/", createOAuthClientAdminRoutes(oauthClientDependencies))
    .route(
      "/",
      createOAuthConsentRoutes({
        createOAuthClientRepository: oauthClientDependencies.createOAuthClientRepository,
        verifyOAuthQuery,
      }),
    )
    .route(
      "/",
      createDataExportRoutes({
        createDataExportRepository: (env) => new D1DataExportRepository(drizzle(env.DB)),
        createPointHistoryRepository,
        createD1CallBudget: (env) => d1CallBudgetOf(env.DB),
      }),
    )
    .route(
      "/",
      createSettingsRestoreRoutes({
        createSettingsRestoreRepository: (env) => new D1SettingsRestoreRepository(drizzle(env.DB)),
        createPointPackageVersionSource: pointPackageDependencies.createPointPackageRepository,
        createIdempotencyDependencies,
        logWriter: structuredLogWriter,
      }),
    )
    .route(
      "/",
      createAnnouncementRoutes({
        ...evaluationCriterionDependencies,
        createPointPackageRepository: pointPackageDependencies.createPointPackageRepository,
        createOAuthClientRepository: oauthClientDependencies.createOAuthClientRepository,
        createAnnouncementRepository: (env) => new D1AnnouncementRepository(drizzle(env.DB)),
      }),
    );
  return createApiApp(v1Routes, { logWriter: structuredLogWriter });
}

/**
 * Cron Triggersの日次の処理を実行する。
 * 期限切れの冪等性の結果と、Better Authの期限切れの検証情報・client assertionの再送防止の記録・セッションを消した後、その実行のD1の呼び出しの予算の残りで、訂正の契機を位置の順に進め、分配の続きを位置の順に進める。
 * 契機か続きの元取引が1つ以上完了した間は、予算の中で契機と続きを繰り返し、ほかの契機や分配を待っていた契機を同じ実行で進める。
 * `env.DB`は、配信入口が呼び出しを数えるD1へ替えたものとする。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ./usecases/distribution/continue-follow-ups.worker.test.ts
 */
export async function runDailyJobs(env: Env, scheduledTime: number): Promise<void> {
  const db = drizzle(env.DB);
  await deleteExpiredRecords(
    {
      idempotencyResults: new D1IdempotencyResultRepository(db),
      authVerifications: new D1AuthVerificationRepository(db),
    },
    {
      now: scheduledTime,
      limit: DAILY_DELETION_LIMIT,
      budget: d1CallBudgetOf(env.DB, DAILY_DELETION_D1_CALL_LIMIT),
    },
  );
  const { budget, ...continuation } = createFollowUpContinuation(env, {
    environment: env.APP_ENV,
  });
  for (;;) {
    const completedTriggers = await continueAllCorrectionTriggers(
      continuation,
      budget,
      scheduledTime,
    );
    const completedOrigins = await continueAllFollowUps(
      continuation.dependencies,
      budget,
      scheduledTime,
    );
    if (completedTriggers + completedOrigins === 0) return;
  }
}
