import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import { calculateExtension, isExtensionTrigger } from "./extension.ts";

describe("calculateExtension", () => {
  const auction = {
    endsAt: new Date("2026-07-11T12:00:00.000Z"),
    extensionCount: 1,
    extensionRule: {
      extensionThresholdSeconds: 300,
      extensionDurationSeconds: 600,
      maxExtensions: 2,
    },
  };

  it("残り時間がしきい値以下なら、延長前の終了時刻から1回延ばす", () => {
    const extended = { endsAt: new Date("2026-07-11T12:10:00.000Z"), extensionCount: 2 };
    expect(calculateExtension(auction, new Date("2026-07-11T11:55:00.000Z"))).toEqual(extended);
    expect(calculateExtension(auction, new Date("2026-07-11T11:59:59.999Z"))).toEqual(extended);
  });

  it("残り時間がしきい値より長ければ延ばさない", () => {
    expect(calculateExtension(auction, new Date("2026-07-11T11:54:59.999Z"))).toBeNull();
  });

  it("延長した回数が上限に達していれば延ばさない", () => {
    expect(
      calculateExtension({ ...auction, extensionCount: 2 }, new Date("2026-07-11T11:59:00.000Z")),
    ).toBeNull();
  });

  it("終了延長ルールがなければ延ばさない", () => {
    expect(
      calculateExtension({ ...auction, extensionRule: null }, new Date("2026-07-11T11:59:00.000Z")),
    ).toBeNull();
  });
});

describe("isExtensionTrigger", () => {
  type Row = [userId: string, priceTickCount: number, quantity: number];

  /** 順位の順に並べた入札を作る。 */
  function rankedBids(rows: Row[]) {
    return rows.map(([userId, priceTickCount, quantity]) => ({
      userId,
      priceTickCount: new BigNumber(priceTickCount),
      quantity,
    }));
  }

  /** 販売数量が2個のオークションで、入札の前後の順位を比べる。 */
  function triggers(before: Row[], after: Row[]) {
    return isExtensionTrigger({
      rankedBidsBefore: rankedBids(before),
      rankedBidsAfter: rankedBids(after),
      remainingQuantity: 2,
    });
  }

  it("現在価格を変えた入札は、延長のきっかけになる", () => {
    expect(
      triggers(
        [
          ["a", 5, 1],
          ["b", 3, 1],
        ],
        [
          ["a", 5, 1],
          ["b", 4, 1],
        ],
      ),
    ).toBe(true);
  });

  it("暫定の落札者を変えた入札は、延長のきっかけになる", () => {
    expect(triggers([], [["a", 0, 1]])).toBe(true);
    expect(
      triggers(
        [
          ["a", 5, 1],
          ["b", 5, 1],
        ],
        [
          ["c", 6, 1],
          ["a", 5, 1],
          ["b", 5, 1],
        ],
      ),
    ).toBe(true);
  });

  it("割当数量を変えた入札は、延長のきっかけになる", () => {
    expect(triggers([["a", 0, 1]], [["a", 0, 2]])).toBe(true);
  });

  it("どれも変えない入札は、延長のきっかけにならない", () => {
    expect(
      triggers(
        [
          ["a", 5, 1],
          ["b", 3, 1],
        ],
        [
          ["a", 9, 1],
          ["b", 3, 1],
        ],
      ),
    ).toBe(false);
    expect(
      triggers(
        [
          ["a", 5, 1],
          ["b", 5, 1],
        ],
        [
          ["b", 9, 1],
          ["a", 5, 1],
        ],
      ),
    ).toBe(false);
    expect(triggers([["a", 0, 1]], [["a", 7, 1]])).toBe(false);
  });
});
