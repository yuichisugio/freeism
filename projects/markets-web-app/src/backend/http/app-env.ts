import type { RequestIdVariables } from "hono/request-id";

import type { ApiErrorCode } from "../../shared/contracts/error-codes.ts";
import type { AccountStatusRepository } from "../usecases/ports/account-status-repository.ts";
import type { AccountsConnectionRepository } from "../usecases/ports/accounts-connection-repository.ts";
import type { AccountsGateway } from "../usecases/ports/accounts-gateway.ts";
import type { AnnouncementRepository } from "../usecases/ports/announcement-repository.ts";
import type { AuctionRepository } from "../usecases/ports/auction-repository.ts";
import type { AuctionRooms } from "../usecases/ports/auction-rooms.ts";
import type { AuctionViewRepository } from "../usecases/ports/auction-view-repository.ts";
import type { AuditLog } from "../usecases/ports/audit-log.ts";
import type { ClaimRepository } from "../usecases/ports/claim-repository.ts";
import type { DeclaredAccountRepository } from "../usecases/ports/declared-account-repository.ts";
import type { HashClaimToken } from "../usecases/ports/hash-claim-token.ts";
import type { IdempotencyResultRepository } from "../usecases/ports/idempotency-result-repository.ts";
import type { Logger } from "../usecases/ports/logger.ts";
import type { Metrics } from "../usecases/ports/metrics.ts";
import type { NotificationRepository } from "../usecases/ports/notification-repository.ts";
import type { PointsConnectionRepository } from "../usecases/ports/points-connection-repository.ts";
import type { PointsGateway } from "../usecases/ports/points-gateway.ts";
import type { PointsProvider } from "../usecases/ports/points-provider.ts";
import type { SettlementViewRepository } from "../usecases/ports/settlement-view-repository.ts";
import type { TradeReviewRepository } from "../usecases/ports/trade-review-repository.ts";
import type { UserRepository } from "../usecases/ports/user-repository.ts";
import type { WatchlistRepository } from "../usecases/ports/watchlist-repository.ts";
import type { Auth } from "../infrastructure/auth/auth.ts";
import type { ConsumeRateLimit } from "../infrastructure/ratelimit/rate-limiter.ts";
import type { Viewer } from "./auth/viewer-middleware.ts";

/**
 * 経路がユースケースへ渡す実装の一覧。
 * 実装は`app.ts`の`createDependencies()`が作り、経路は`c.var.dependencies`から受け取る。
 * ユースケースは必要な項目だけを引数の型に書くため、経路はこの一覧をそのまま渡す。
 */
export interface Dependencies {
  auth: Auth;
  consumeRateLimit: ConsumeRateLimit;
  logger: Logger;
  auditLog: AuditLog;
  metrics: Metrics;
  idempotencyResults: IdempotencyResultRepository;
  pointsProviders: readonly PointsProvider[];
  pointsConnections: PointsConnectionRepository;
  pointsGateway: PointsGateway;
  accountsConnections: AccountsConnectionRepository;
  accountsGateway: AccountsGateway;
  auctions: AuctionRepository;
  auctionViews: AuctionViewRepository;
  auctionRooms: AuctionRooms;
  settlementViews: SettlementViewRepository;
  tradeReviews: TradeReviewRepository;
  claims: ClaimRepository;
  hashClaimToken: HashClaimToken;
  declaredAccounts: DeclaredAccountRepository;
  users: UserRepository;
  accountStatuses: AccountStatusRepository;
  watchlist: WatchlistRepository;
  notifications: NotificationRepository;
  announcements: AnnouncementRepository;
}

/** `/api/*`の全経路で使うHonoの環境型。 */
export interface AppEnv {
  Bindings: Env;
  Variables: RequestIdVariables & {
    dependencies: Dependencies;
    /** ログインしている本人。未ログインなら`null`。 */
    viewer: Viewer | null;
    /** 失敗の応答に入れたエラーコード。運用のログに使う。 */
    errorCode?: ApiErrorCode;
  };
}
