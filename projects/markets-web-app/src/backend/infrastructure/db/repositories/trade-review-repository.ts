import { and, eq, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type {
  NewTradeReview,
  TradeReviewRepository,
} from "../../../usecases/ports/trade-review-repository.ts";
import { settlement, tradeReview } from "../schema/settlement.ts";
import { insertNotifications } from "./notification-statements.ts";

/** D1に、相互評価と、評価されたことの通知を保存する。 */
export class D1TradeReviewRepository implements TradeReviewRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async replace({
    settlementId,
    winnerUserId,
    reviewerUserId,
    revieweeUserId,
    rating,
    comment,
  }: NewTradeReview) {
    const now = new Date();
    const isSettled = and(eq(settlement.id, settlementId), eq(settlement.status, "SETTLED"))!;
    const isSameReview = and(
      eq(tradeReview.settlementId, settlementId),
      eq(tradeReview.winnerUserId, winnerUserId),
      eq(tradeReview.reviewerUserId, reviewerUserId),
    )!;
    const [, [saved]] = await this.#db.batch([
      // 初めての評価かを判定できるように、評価より先に通知を作る。
      insertNotifications(
        this.#db,
        {
          notificationType: "REVIEW_RECEIVED",
          target: { settlementId, winnerUserId },
          recipientUserIds: [revieweeUserId],
          receivedAt: now,
        },
        sql`EXISTS (SELECT 1 FROM ${settlement} WHERE ${isSettled}) AND NOT EXISTS (SELECT 1 FROM ${tradeReview} WHERE ${isSameReview})`,
      ),
      this.#db
        .insert(tradeReview)
        .select(
          this.#db
            .select({
              settlementId: settlement.id,
              winnerUserId: sql<string>`${winnerUserId}`.as("winner_user_id"),
              reviewerUserId: sql<string>`${reviewerUserId}`.as("reviewer_user_id"),
              rating: sql<number>`${rating}`.as("rating"),
              comment: sql<string>`${comment}`.as("comment"),
              createdAt: sql`${now.getTime()}`.as("created_at"),
              updatedAt: sql`${now.getTime()}`.as("updated_at"),
            })
            .from(settlement)
            .where(isSettled),
        )
        .onConflictDoUpdate({
          target: [tradeReview.settlementId, tradeReview.winnerUserId, tradeReview.reviewerUserId],
          set: { rating, comment, updatedAt: now },
        })
        .returning({ rating: tradeReview.rating, comment: tradeReview.comment }),
    ]);
    return saved;
  }
}
