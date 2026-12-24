import { DurableObject } from "cloudflare:workers";

/**
 * 1つのオークションの入札・即時購入・開始・終了を、順番に処理するDurable Object。
 */
export class AuctionRoom extends DurableObject<Env> {}
