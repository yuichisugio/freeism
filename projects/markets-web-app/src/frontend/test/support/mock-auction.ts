import { type WebSocketHandlerConnection, ws } from "msw/ws";

import type { AuctionDetail, Bid } from "../../../shared/contracts/auctions.ts";
import type { PointsConnection } from "../../../shared/contracts/points-connections.ts";
import { dataResponse, mockApi, pageResponse, server } from "./mock-api.ts";

/** 詳細の画面のテストで使う、オークションと連携の値。 */

export const HOUR = 3_600_000;

export function isoAfter(milliseconds: number): string {
  return new Date(Date.now() + milliseconds).toISOString();
}

export const VIEWER = { userId: "user-me", name: "青葉" };

/** 開催中で、誰も入札していないオークション。販売数量は3、1単位は10とする。 */
export function createAuction(overrides: Partial<AuctionDetail> = {}): AuctionDetail {
  return {
    auctionId: "auction-1",
    title: "設計レビュー 60分",
    description: "TypeScriptの設計を一緒に見直します。",
    externalUrls: ["https://example.com/review"],
    seller: { userId: "user-seller", name: "出品する人" },
    providerId: "points-standard",
    providerDisplayName: "Freeism Points",
    status: "OPEN",
    version: 5,
    startsAt: isoAfter(-24 * HOUR),
    endsAt: isoAfter(48 * HOUR + 60_000),
    extensionThresholdSeconds: null,
    extensionDurationSeconds: null,
    maxExtensions: null,
    extensionCount: 0,
    packageNames: [],
    components: [
      { evaluationCriterionId: "criterion-env", name: "環境保全", weight: 3, minimumUnit: "1" },
      { evaluationCriterionId: "criterion-hidden", name: null, weight: 2, minimumUnit: "0.5" },
    ],
    packageTick: "10",
    currentPrice: "0",
    buyNowPrice: null,
    quantity: 3,
    remainingQuantity: 3,
    buyNowPending: false,
    bidders: [],
    viewer: { autoBidMaxTickCount: null, pointsConnectionId: null, isWatched: false },
    ...overrides,
  };
}

export function createBid(overrides: Partial<Bid> = {}): Bid {
  return {
    userId: "user-b",
    name: "若葉",
    reachedSequence: 1,
    priceTickCount: "5",
    quantity: 1,
    bidType: "MANUAL",
    bidAt: "2026-07-01T03:00:00.000Z",
    ...overrides,
  };
}

export function createConnection(overrides: Partial<PointsConnection> = {}): PointsConnection {
  return {
    pointsConnectionId: "connection-1",
    providerId: "points-standard",
    providerDisplayName: "Freeism Points",
    pointsUserId: "points-user-1",
    isActive: true,
    ...overrides,
  };
}

/**
 * 詳細の画面が取得するAPIを、値を書き換えられる偽物にする。
 * 残高は、環境保全が100、非公開の評価軸は行なしとする。
 */
export function mockAuction({
  auction = createAuction(),
  bids = [],
  connections = [createConnection()],
}: { auction?: AuctionDetail; bids?: Bid[]; connections?: PointsConnection[] } = {}) {
  const state = { auction, bids };
  const auctionCalls = mockApi("QUERY", "/auctions/auction-1", () => dataResponse(state.auction));
  const bidCalls = mockApi("QUERY", "/auctions/auction-1/bids", () => pageResponse(state.bids));
  mockApi("QUERY", "/me/points-connections", () => dataResponse(connections));
  mockApi("QUERY", "/me/points-connections/:connectionId/balances", () =>
    dataResponse([
      {
        evaluationCriterionId: "criterion-env",
        name: "環境保全",
        status: "ACTIVE",
        minimumUnit: "1",
        balance: "100",
      },
    ]),
  );
  return { state, auctionCalls, bidCalls, events: mockAuctionEvents() };
}

/** `auction-1`のリアルタイム配信の偽物。`connections`には、接続を開いた順に入る。 */
export function mockAuctionEvents() {
  const connections: WebSocketHandlerConnection["client"][] = [];
  const link = ws.link("ws://localhost:3001/api/v1/auctions/auction-1/events");
  server.use(
    link.addEventListener("connection", ({ client }) => {
      connections.push(client);
    }),
  );
  return {
    connections,
    /** 最後の接続へ、1件の変更を送る。 */
    send: (version: number, data: object, occurredAt = "2026-07-02T03:00:00.000Z") =>
      connections.at(-1)!.send(
        JSON.stringify({
          type: "AUCTION_UPDATED",
          auctionId: "auction-1",
          version,
          occurredAt,
          data,
        }),
      ),
  };
}
