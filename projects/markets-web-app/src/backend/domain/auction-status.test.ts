import { describe, expect, it } from "vite-plus/test";

import {
  findBiddingRejection,
  findCancellationRejection,
  findEditRejection,
  findNextAuctionStatus,
  findNextTransitionTime,
} from "./auction-status.ts";

const STARTS_AT = new Date("2026-07-11T12:00:00.000Z");
const ENDS_AT = new Date("2026-07-12T12:00:00.000Z");
const BEFORE_START = new Date("2026-07-11T11:59:59.999Z");
const OPENING = new Date("2026-07-11T18:00:00.000Z");
const BEFORE_END = new Date("2026-07-12T11:59:59.999Z");

const scheduled = {
  status: "SCHEDULED",
  startsAt: STARTS_AT,
  endsAt: ENDS_AT,
  remainingQuantity: 3,
  buyNowPending: false,
} as const;
const open = { ...scheduled, status: "OPEN" } as const;
const closing = { ...scheduled, status: "CLOSING" } as const;
const cancelled = { ...scheduled, status: "CANCELLED" } as const;

describe("findNextAuctionStatus", () => {
  it("開始時刻になったら開始する", () => {
    expect(findNextAuctionStatus(scheduled, BEFORE_START)).toBeNull();
    expect(findNextAuctionStatus(scheduled, STARTS_AT)).toBe("OPEN");
  });

  it("開始前のまま終了時刻を過ぎていても、先に開始する", () => {
    expect(findNextAuctionStatus(scheduled, ENDS_AT)).toBe("OPEN");
  });

  it("終了時刻になったら終了する", () => {
    expect(findNextAuctionStatus(open, BEFORE_END)).toBeNull();
    expect(findNextAuctionStatus(open, ENDS_AT)).toBe("CLOSING");
  });

  it("即時購入で売り切れたら、終了時刻の前でも終了する", () => {
    expect(findNextAuctionStatus({ ...open, remainingQuantity: 0 }, OPENING)).toBe("CLOSING");
  });

  it("即時購入の結果を待つ間は、売り切れや終了時刻でも終了しない", () => {
    const pending = { ...open, remainingQuantity: 0, buyNowPending: true };
    expect(findNextAuctionStatus(pending, OPENING)).toBeNull();
    expect(findNextAuctionStatus(pending, ENDS_AT)).toBeNull();
  });

  it("終了したオークションと取り消したオークションは進めない", () => {
    expect(findNextAuctionStatus(closing, ENDS_AT)).toBeNull();
    expect(findNextAuctionStatus(cancelled, ENDS_AT)).toBeNull();
  });
});

describe("findNextTransitionTime", () => {
  it("開始前は開始時刻、開催中は終了時刻を返す", () => {
    expect(findNextTransitionTime({ ...scheduled, nextAttemptAt: null }, BEFORE_START)).toEqual(
      STARTS_AT,
    );
    expect(findNextTransitionTime({ ...open, nextAttemptAt: null }, OPENING)).toEqual(ENDS_AT);
  });

  it("即時購入の結果を待つ間は、終了時刻を過ぎるまで、終了時刻と精算の試行時刻の早い方を返す", () => {
    const after = new Date("2026-07-12T12:01:00.000Z");
    const pending = { ...open, buyNowPending: true };
    const next = (nextAttemptAt: Date, now: Date) =>
      findNextTransitionTime({ ...pending, nextAttemptAt }, now);
    expect(next(BEFORE_END, OPENING)).toEqual(BEFORE_END);
    expect(next(after, BEFORE_END)).toEqual(ENDS_AT);
    expect(next(after, ENDS_AT)).toEqual(after);
  });

  it("終了したオークションでは、精算の試行時刻だけを返す", () => {
    expect(findNextTransitionTime({ ...closing, nextAttemptAt: ENDS_AT }, OPENING)).toEqual(
      ENDS_AT,
    );
  });

  it("精算のない、終了したオークションと取り消したオークションには、次の時刻がない", () => {
    expect(findNextTransitionTime({ ...closing, nextAttemptAt: null }, OPENING)).toBeNull();
    expect(findNextTransitionTime({ ...cancelled, nextAttemptAt: null }, BEFORE_START)).toBeNull();
  });
});

describe("findBiddingRejection", () => {
  it("開催中で終了時刻の前だけ受け付ける", () => {
    expect(findBiddingRejection(open, BEFORE_END)).toBeNull();
    expect(findBiddingRejection(open, ENDS_AT)).toBe("AUCTION_NOT_OPEN");
    expect(findBiddingRejection(scheduled, OPENING)).toBe("AUCTION_NOT_OPEN");
    expect(findBiddingRejection(closing, OPENING)).toBe("AUCTION_NOT_OPEN");
    expect(findBiddingRejection(cancelled, OPENING)).toBe("AUCTION_NOT_OPEN");
  });

  it("即時購入の結果を待つ間は拒否する", () => {
    expect(findBiddingRejection({ ...open, buyNowPending: true }, OPENING)).toBe("BUY_NOW_PENDING");
  });

  it("即時購入の結果を待つ間に終了時刻を過ぎたら、終了を理由に拒否する", () => {
    expect(findBiddingRejection({ ...open, buyNowPending: true }, ENDS_AT)).toBe(
      "AUCTION_NOT_OPEN",
    );
  });
});

describe("findEditRejection", () => {
  it("開始時刻の前だけ編集できる", () => {
    expect(findEditRejection(scheduled, BEFORE_START)).toBeNull();
    expect(findEditRejection(scheduled, STARTS_AT)).toBe("AUCTION_ALREADY_STARTED");
    expect(findEditRejection(open, OPENING)).toBe("AUCTION_ALREADY_STARTED");
    expect(findEditRejection(cancelled, BEFORE_START)).toBe("AUCTION_CANCELLED");
  });
});

describe("findCancellationRejection", () => {
  const seller = { isSeller: true, isAppAdmin: false };
  const appAdmin = { isSeller: false, isAppAdmin: true };

  it("作成者は開始時刻の前だけ取り消せる", () => {
    expect(findCancellationRejection(scheduled, seller, BEFORE_START)).toBeNull();
    expect(findCancellationRejection(scheduled, seller, STARTS_AT)).toBe("AUCTION_ALREADY_STARTED");
    expect(findCancellationRejection(open, seller, OPENING)).toBe("AUCTION_ALREADY_STARTED");
  });

  it("appAdminは終了時刻の前なら開催中も取り消せる", () => {
    expect(findCancellationRejection(scheduled, appAdmin, BEFORE_START)).toBeNull();
    expect(findCancellationRejection(open, appAdmin, BEFORE_END)).toBeNull();
    expect(findCancellationRejection(open, appAdmin, ENDS_AT)).toBe("AUCTION_NOT_OPEN");
    expect(findCancellationRejection(closing, appAdmin, OPENING)).toBe("AUCTION_NOT_OPEN");
  });

  it("自分の出品を取り消すappAdminには、appAdminの条件を使う", () => {
    const sellerAdmin = { isSeller: true, isAppAdmin: true };
    expect(findCancellationRejection(open, sellerAdmin, OPENING)).toBeNull();
  });

  it("即時購入の結果を待つ間は拒否する", () => {
    const pending = { ...open, buyNowPending: true };
    expect(findCancellationRejection(pending, appAdmin, OPENING)).toBe("BUY_NOW_PENDING");
  });

  it("取り消したオークションは、もう一度取り消せない", () => {
    expect(findCancellationRejection(cancelled, seller, BEFORE_START)).toBe("AUCTION_CANCELLED");
    expect(findCancellationRejection(cancelled, appAdmin, BEFORE_START)).toBe("AUCTION_CANCELLED");
  });

  it("作成者でもappAdminでもなければ拒否する", () => {
    const other = { isSeller: false, isAppAdmin: false };
    expect(findCancellationRejection(scheduled, other, BEFORE_START)).toBe("PERMISSION_DENIED");
  });
});
