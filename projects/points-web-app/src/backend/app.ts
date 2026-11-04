import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";

import { createApiApp } from "./http/api-app";
import type { V1Env } from "./http/api-env";
import { createAccountClosureRoutes } from "./http/routes/account-closure-routes";
import { createSearchRoutes } from "./http/routes/search-routes";
import { createUserProfileRoutes } from "./http/routes/user-profile-routes";
import { D1AuthVerificationRepository } from "./infrastructure/db/repositories/d1-auth-verification-repository";
import { D1IdempotencyResultRepository } from "./infrastructure/db/repositories/d1-idempotency-result-repository";
import { D1ProfileSectionRepository } from "./infrastructure/db/repositories/d1-profile-section-repository";
import { D1SearchRepository } from "./infrastructure/db/repositories/d1-search-repository";
import { D1UserRepository } from "./infrastructure/db/repositories/d1-user-repository";
import { structuredLogWriter } from "./infrastructure/observability/structured-log-writer";
import { deleteExpiredRecords } from "./usecases/delete-expired-records";

/**
 * 日次Cronの1回で、表ごとに消す期限切れの行の上限件数。
 */
const DAILY_DELETION_LIMIT = 1_000;

/**
 * Points APIのHonoアプリを組み立てる。
 * Points独自のAPIの経路は、各機能の段階で`/api/v1`へ加える。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#各領域の役割と依存関係
 */
export function createApp() {
  const createUserRepository = (env: Env) => new D1UserRepository(drizzle(env.DB));
  const v1Routes = new Hono<V1Env>()
    .route(
      "/",
      createAccountClosureRoutes({ createUserRepository, logWriter: structuredLogWriter }),
    )
    .route(
      "/",
      createUserProfileRoutes({
        createUserRepository,
        createProfileSectionRepository: () => new D1ProfileSectionRepository(),
      }),
    )
    .route(
      "/",
      createSearchRoutes({
        createSearchRepository: (env) => new D1SearchRepository(drizzle(env.DB)),
      }),
    );
  return createApiApp(v1Routes, { logWriter: structuredLogWriter });
}

/**
 * Cron Triggersの日次の処理を実行する。
 * 期限切れの冪等性の結果と、Better Authの期限切れの検証情報を消す。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export async function runDailyJobs(env: Env, scheduledTime: number): Promise<void> {
  const db = drizzle(env.DB);
  await deleteExpiredRecords(
    {
      idempotencyResults: new D1IdempotencyResultRepository(db),
      authVerifications: new D1AuthVerificationRepository(db),
    },
    { now: scheduledTime, limit: DAILY_DELETION_LIMIT },
  );
}
