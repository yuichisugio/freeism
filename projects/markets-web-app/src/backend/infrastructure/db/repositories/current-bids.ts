import { type SQL, sql } from "drizzle-orm";

import { bid } from "../schema/bid.ts";

/**
 * 入札者ごとの現在の入札の行を選ぶ。
 * 入札者の一番新しい入札だけを索引でたどり、入札の件数ではなく入札者の人数に比例する行数で読む。
 */
export function currentBidRowIds(auctionId: string): SQL {
  return sql`(
    WITH RECURSIVE current_bid (row_id) AS (
      SELECT (
        SELECT rowid FROM bid
        WHERE auction_id = ${auctionId}
        ORDER BY points_connection_id DESC, reached_sequence DESC
        LIMIT 1
      )
      UNION ALL
      SELECT (
        SELECT next.rowid FROM bid AS next
        WHERE next.auction_id = previous.auction_id
          AND next.points_connection_id < previous.points_connection_id
        ORDER BY next.points_connection_id DESC, next.reached_sequence DESC
        LIMIT 1
      )
      FROM current_bid
      JOIN bid AS previous ON previous.rowid = current_bid.row_id
    )
    SELECT row_id FROM current_bid WHERE row_id IS NOT NULL
  )`;
}

/**
 * 現在の入札の額へ、現在の数量で初めて到達した順序を求める。
 * 再入札では額も数量も下がらないため、額と数量が現在と同じ入札は、一番新しい入札まで続けて並ぶ。
 * 額か数量が違う最後の入札の、次の入札の順序とする。
 * @see ../../../../domain/bid-standings.ts
 */
export function firstReachedSequence(): SQL<number> {
  return sql<number>`(
    SELECT min(same.reached_sequence) FROM bid AS same
    WHERE same.auction_id = ${bid.auctionId}
      AND same.points_connection_id = ${bid.pointsConnectionId}
      AND same.reached_sequence > coalesce((
        SELECT max(earlier.reached_sequence) FROM bid AS earlier
        WHERE earlier.auction_id = ${bid.auctionId}
          AND earlier.points_connection_id = ${bid.pointsConnectionId}
          AND (earlier.price_tick_count, earlier.quantity) <> (${bid.priceTickCount}, ${bid.quantity})
      ), 0)
  )`;
}
