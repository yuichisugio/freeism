import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { methodNotAllowed } from "hono/method-not-allowed";

import { POINTS_PROVIDER_ID_PREFIX } from "../shared/contracts/auth.ts";
import type { AppEnv, Dependencies } from "./http/app-env.ts";
import { resolveViewer } from "./http/auth/viewer-middleware.ts";
import { createBaseApp } from "./http/base-app.ts";
import { auditAdminOperation } from "./http/middleware/audit-middleware.ts";
import { betterAuthRetryAfter, commonRateLimit } from "./http/middleware/rate-limit-middleware.ts";
import { problemResponse } from "./http/problem-details.ts";
import { accountRoutes } from "./http/routes/account-routes.ts";
import { accountsConnectionRoutes } from "./http/routes/accounts-connection-routes.ts";
import { announcementRoutes } from "./http/routes/announcement-routes.ts";
import { auctionEventRoutes } from "./http/routes/auction-event-routes.ts";
import { auctionImportRoutes } from "./http/routes/auction-import-routes.ts";
import { auctionRoutes } from "./http/routes/auction-routes.ts";
import { auctionViewRoutes } from "./http/routes/auction-view-routes.ts";
import { badgeRoutes } from "./http/routes/badge-routes.ts";
import { bidRoutes } from "./http/routes/bid-routes.ts";
import { buyNowRoutes } from "./http/routes/buy-now-routes.ts";
import { claimRoutes } from "./http/routes/claim-routes.ts";
import { historyRoutes } from "./http/routes/history-routes.ts";
import { notificationRoutes } from "./http/routes/notification-routes.ts";
import { pointsConnectionRoutes } from "./http/routes/points-connection-routes.ts";
import { pointsProviderRoutes } from "./http/routes/points-provider-routes.ts";
import { settlementRoutes } from "./http/routes/settlement-routes.ts";
import { userRoutes } from "./http/routes/user-routes.ts";
import { watchlistRoutes } from "./http/routes/watchlist-routes.ts";
import { AccountsApi } from "./infrastructure/accounts/accounts-api.ts";
import { AuctionRoomClient } from "./infrastructure/auction-room/auction-room-client.ts";
import type { AuctionRoomDependencies } from "./infrastructure/auction-room/auction-room.ts";
import { createAuth } from "./infrastructure/auth/auth.ts";
import {
  readAccountsClient,
  readPointsClients,
} from "./infrastructure/auth/oauth-client-config.ts";
import { createTokenCipher } from "./infrastructure/auth/token-cipher.ts";
import { createClaimTokenHasher } from "./infrastructure/crypto/claim-token-hasher.ts";
import { D1AccountStatusRepository } from "./infrastructure/db/repositories/account-status-repository.ts";
import { D1AccountsConnectionRepository } from "./infrastructure/db/repositories/accounts-connection-repository.ts";
import { D1AnnouncementRepository } from "./infrastructure/db/repositories/announcement-repository.ts";
import { D1AuctionRepository } from "./infrastructure/db/repositories/auction-repository.ts";
import { D1AuctionRoomRepository } from "./infrastructure/db/repositories/auction-room-repository.ts";
import { D1AuctionViewRepository } from "./infrastructure/db/repositories/auction-view-repository.ts";
import { D1ClaimRepository } from "./infrastructure/db/repositories/claim-repository.ts";
import { D1DeclaredAccountRepository } from "./infrastructure/db/repositories/declared-account-repository.ts";
import { D1DueAuctionRepository } from "./infrastructure/db/repositories/due-auction-repository.ts";
import { D1ExpiredRecordRepository } from "./infrastructure/db/repositories/expired-record-repository.ts";
import { D1IdempotencyResultRepository } from "./infrastructure/db/repositories/idempotency-result-repository.ts";
import { D1NotificationRepository } from "./infrastructure/db/repositories/notification-repository.ts";
import { D1PointsConnectionRepository } from "./infrastructure/db/repositories/points-connection-repository.ts";
import { D1SettlementViewRepository } from "./infrastructure/db/repositories/settlement-view-repository.ts";
import { D1TradeReviewRepository } from "./infrastructure/db/repositories/trade-review-repository.ts";
import { D1UserRepository } from "./infrastructure/db/repositories/user-repository.ts";
import { D1WatchlistRepository } from "./infrastructure/db/repositories/watchlist-repository.ts";
import { createAuditLog, createLogger } from "./infrastructure/observability/logger.ts";
import { createMetrics } from "./infrastructure/observability/metrics.ts";
import { PointsApi } from "./infrastructure/points/points-api.ts";
import { PointsSettlements } from "./infrastructure/points/points-settlements.ts";
import { PointsTokens } from "./infrastructure/points/points-tokens.ts";
import { createRateLimiter } from "./infrastructure/ratelimit/rate-limiter.ts";

/**
 * `/api/*`のHonoアプリを組み立てる。
 * ユースケースと外側の実装をつなぐのは、このファイルだけとする。
 *
 * 経路を足すときは、`http/routes/{resource}-routes.ts`に`Hono<AppEnv>`を作り、`createMarketsApi()`へ並べる。
 * ユースケースが新しい実装を使うときは、`Dependencies`に項目を足し、`createDependencies()`で作る。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#フォルダ構成
 */
export function createApp() {
  return createBaseApp((env) => createLogger(env.APP_ENV), createDependencies)
    .route("/api/auth", createAuthApi())
    .route("/api/v1", createMarketsApi());
}

/** Workerの変数とバインディングから、外側の実装を作る。 */
export function createDependencies(env: Env): Dependencies {
  const db = drizzle(env.DB);
  const auth = createAuth(env);
  const pointsTokens = new PointsTokens(db, readPointsClients(env), createTokenCipher(auth));
  return {
    auth,
    consumeRateLimit: createRateLimiter(env.RATE_LIMITER),
    logger: createLogger(env.APP_ENV),
    auditLog: createAuditLog(env.APP_ENV),
    metrics: createMetrics(env.OPS_METRICS, env.APP_ENV),
    idempotencyResults: new D1IdempotencyResultRepository(db),
    pointsProviders: env.POINTS_PROVIDERS.map(({ id, displayName, acceptsNewAuctions }) => ({
      providerId: `${POINTS_PROVIDER_ID_PREFIX}${id}`,
      displayName,
      acceptsNewAuctions,
    })),
    pointsConnections: new D1PointsConnectionRepository(db),
    pointsGateway: new PointsApi(pointsTokens),
    accountsConnections: new D1AccountsConnectionRepository(db),
    accountsGateway: new AccountsApi(readAccountsClient(env)),
    auctions: new D1AuctionRepository(db),
    auctionViews: new D1AuctionViewRepository(db),
    auctionRooms: new AuctionRoomClient(env.AUCTION_ROOMS, createLogger(env.APP_ENV)),
    settlementViews: new D1SettlementViewRepository(db),
    tradeReviews: new D1TradeReviewRepository(db),
    claims: new D1ClaimRepository(db),
    hashClaimToken: createClaimTokenHasher(env.CLAIM_TOKEN_HMAC_KEY),
    declaredAccounts: new D1DeclaredAccountRepository(db),
    users: new D1UserRepository(db),
    accountStatuses: new D1AccountStatusRepository(db),
    watchlist: new D1WatchlistRepository(db),
    notifications: new D1NotificationRepository(db),
    announcements: new D1AnnouncementRepository(db),
  };
}

/** AuctionRoomの中で使う、外側の実装を作る。 */
export function createAuctionRoomDependencies(env: Env): AuctionRoomDependencies {
  const db = drizzle(env.DB);
  const cipher = createTokenCipher(createAuth(env));
  return {
    rooms: new D1AuctionRoomRepository(db),
    idempotencyResults: new D1IdempotencyResultRepository(db),
    settlements: new PointsSettlements(new PointsTokens(db, readPointsClients(env), cipher)),
    logger: createLogger(env.APP_ENV),
    metrics: createMetrics(env.OPS_METRICS, env.APP_ENV),
  };
}

/** 5分ごとのCronの処理が使う、外側の実装を作る。 */
export function createScheduledDependencies(env: Env) {
  const db = drizzle(env.DB);
  return {
    logger: createLogger(env.APP_ENV),
    auctionRooms: new AuctionRoomClient(env.AUCTION_ROOMS, createLogger(env.APP_ENV)),
    dueAuctions: new D1DueAuctionRepository(db),
    expiredRecords: new D1ExpiredRecordRepository(db),
  };
}

// --------------------------------------------------

/** Better Authへ委譲する、認証の標準API。 */
function createAuthApi() {
  const app = new Hono<AppEnv>();
  app.use(betterAuthRetryAfter);
  app.post("/admin/set-role", auditAdminOperation({ operation: "set-role" }));
  app.post("/admin/ban-user", auditAdminOperation({ operation: "ban-user", nextStatus: "BANNED" }));
  app.post(
    "/admin/unban-user",
    auditAdminOperation({ operation: "unban-user", nextStatus: "ACTIVE" }),
  );
  // 標準の制限に加えて、共通枠でも数える経路。
  for (const path of ["/admin/*", "/list-accounts", "/unlink-account"]) {
    app.use(path, resolveViewer, commonRateLimit);
  }
  return app.all("/*", (c) => c.var.dependencies.auth.handler(c.req.raw));
}

/** Markets独自API。 */
function createMarketsApi() {
  const app = new Hono<AppEnv>();
  app.use(
    methodNotAllowed({
      app,
      onMethodNotAllowed: (c, methods) => {
        c.header("Allow", methods.join(", "));
        return problemResponse(c, "METHOD_NOT_ALLOWED");
      },
    }),
    csrf(),
  );
  // 本人の確認と共通枠の対象にしない経路は、ここへ並べる。
  app.route("/", badgeRoutes);
  app.use(resolveViewer, commonRateLimit);
  return app
    .route("/", pointsProviderRoutes)
    .route("/", pointsConnectionRoutes)
    .route("/", accountsConnectionRoutes)
    .route("/", auctionRoutes)
    .route("/", auctionImportRoutes)
    .route("/", auctionViewRoutes)
    .route("/", auctionEventRoutes)
    .route("/", bidRoutes)
    .route("/", buyNowRoutes)
    .route("/", settlementRoutes)
    .route("/", historyRoutes)
    .route("/", claimRoutes)
    .route("/", userRoutes)
    .route("/", accountRoutes)
    .route("/", watchlistRoutes)
    .route("/", notificationRoutes)
    .route("/", announcementRoutes);
}
