import type BigNumber from "bignumber.js";

import type { AuctionStatus } from "../../domain/auction-status.ts";

/**
 * オークションに起きた1つの出来事の、公開できる差分。
 * 自動入札の上限、支払名義、残高は入れない。
 */
export type AuctionEventData =
  | {
      eventType: "BID";
      /** 入札者。 */
      userId: string;
      /** 入札者の表示名。 */
      name: string;
      reachedSequence: number;
      priceTickCount: BigNumber;
      quantity: number;
      bidType: "MANUAL" | "AUTO";
    }
  | { eventType: "STATUS_CHANGED"; status: AuctionStatus }
  | { eventType: "EXTENDED"; endsAt: Date; extensionCount: number }
  | {
      eventType: "QUANTITY_CHANGED";
      remainingQuantity: number;
      /** 即時購入の結果を待っているか。 */
      buyNowPending: boolean;
    };

/** 1回のコミットで変わったオークションの内容。 */
export interface AuctionUpdate {
  auctionId: string;
  /** コミットの後の`auction.version`。 */
  version: number;
  occurredAt: Date;
  /** 起きた順の出来事。どれも同じ`version`で配信する。 */
  events: readonly AuctionEventData[];
}

/**
 * オークションの変更を、画面を開いている購読者へ配信する。
 * D1のコミットが成功した後に呼ぶ。
 * 切れた接続への配信の失敗は投げないため、確定した操作の成否に影響しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#リアルタイム配信
 */
export interface AuctionEventPublisher {
  publish(update: AuctionUpdate): void;
}
