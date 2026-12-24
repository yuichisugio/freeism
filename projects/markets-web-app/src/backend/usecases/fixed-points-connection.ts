import type { SettlementStatus } from "../domain/settlement-plan.ts";

/**
 * 本人がオークションで固定した支払名義を返す。
 * 入札も、成立しうる即時購入もなければ、`null`を返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#bid
 */
export function findFixedConnectionId(
  {
    bidders,
    buyNowSettlements,
  }: {
    bidders: readonly { userId: string; pointsConnectionId: string }[];
    buyNowSettlements: readonly {
      buyerUserId: string;
      pointsConnectionId: string;
      status: SettlementStatus;
    }[];
  },
  userId: string,
): string | null {
  const payment =
    bidders.find((bidder) => bidder.userId === userId) ??
    buyNowSettlements.find(
      ({ buyerUserId, status }) => buyerUserId === userId && status !== "FAILED_RESTORED",
    );
  return payment?.pointsConnectionId ?? null;
}
