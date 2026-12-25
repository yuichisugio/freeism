import { afterEach, expect, it, vi } from "vite-plus/test";

import type { AuctionStatus } from "../../domain/auction-status.ts";
import type { RoomAuction } from "../ports/auction-room-repository.ts";
import type { MetricPoint } from "../ports/metrics.ts";
import { advanceAuction } from "./advance-auction.ts";

/**
 * 開始と終了の遅れの記録を確かめる。
 * 状態の保存・通知・配信は、AuctionRoomのテストで確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ログとメトリクス
 */

const STARTS_AT = new Date("2026-07-11T12:00:00.000Z");
const ENDS_AT = new Date("2026-07-11T13:00:00.000Z");

afterEach(() => {
  vi.useRealTimers();
});

/** 指定した日時に状態を進め、記録したメトリクスを返す。 */
async function advanceAt(
  now: string,
  initial: { status: AuctionStatus; remainingQuantity: number },
) {
  vi.useFakeTimers({ now: new Date(now) });
  let auction = {
    id: "auction",
    version: 1,
    startsAt: STARTS_AT,
    endsAt: ENDS_AT,
    buyNowPending: false,
    pointPackageComponents: [
      { evaluationCriterionId: "criterion", weight: 1, minimumUnit: "1" },
    ] as RoomAuction["pointPackageComponents"],
    ...initial,
  } as RoomAuction;
  const points: MetricPoint[] = [];
  await advanceAuction(
    {
      rooms: {
        get: async () => auction,
        getStandings: async () => ({ bidders: [], bids: [], autoBids: [] }),
        listBids: async () => [],
        findPayerName: async () => undefined,
        commit: async (_, { nextVersion, status }) => {
          auction = { ...auction, version: nextVersion, status: status! };
          return true;
        },
      },
      publisher: { publish: () => undefined },
      metrics: { record: (point) => points.push(point) },
    },
    auction.id,
  );
  return points;
}

it("予定の時刻から、開始と終了を確定するまでの遅れを、それぞれ記録する", async () => {
  expect(
    await advanceAt("2026-07-11T13:00:05.000Z", { status: "SCHEDULED", remainingQuantity: 1 }),
  ).toEqual([
    { event: "AUCTION_START_DELAY", delaySeconds: 3_605 },
    { event: "AUCTION_CLOSE_DELAY", delaySeconds: 5 },
  ]);
});

it("売り切れによる終了では、遅れを0とする", async () => {
  expect(
    await advanceAt("2026-07-11T12:30:00.000Z", { status: "OPEN", remainingQuantity: 0 }),
  ).toEqual([{ event: "AUCTION_CLOSE_DELAY", delaySeconds: 0 }]);
});
