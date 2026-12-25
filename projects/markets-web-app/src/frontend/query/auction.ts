import type { AuctionDetail, Bid } from "../../shared/contracts/auctions.ts";
import { apiPath } from "../api/api-client.ts";
import { dataQuery, pageQuery } from "./api-query.ts";

/** オークションの現在の状態の取得。 */
export function auctionQuery(auctionId: string) {
  return dataQuery<AuctionDetail>("public", apiPath`/auctions/${auctionId}`);
}

/** オークションの入札履歴の取得。 */
export function bidsQuery(auctionId: string, page = 1) {
  return pageQuery<Bid>("public", apiPath`/auctions/${auctionId}/bids`, { page });
}
