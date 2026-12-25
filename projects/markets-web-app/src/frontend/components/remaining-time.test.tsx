import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { RemainingTime } from "./remaining-time.tsx";

const NOW = "2026-07-11T12:00:00Z";

describe("RemainingTime", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(NOW) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    [
      "開始前は、開始までの時間",
      { status: "SCHEDULED", startsAt: "2026-07-13T15:30:00Z" },
      "開始まで2日3時間",
    ],
    ["開催中は、終了までの時間", { endsAt: "2026-07-11T17:05:59Z" }, "残り5時間5分"],
    ["1時間未満は、分", { endsAt: "2026-07-11T12:59:59Z" }, "残り59分"],
    ["1分未満は、その旨", { endsAt: "2026-07-11T12:00:59Z" }, "残り1分未満"],
    ["終了時刻を過ぎたら、終了", { endsAt: NOW }, "終了"],
    ["終了処理中は、終了時刻の前でも終了", { status: "CLOSING" }, "終了"],
    ["取り消したら、取消", { status: "CANCELLED" }, "取消"],
    [
      "終了時刻を過ぎて即時購入の結果を待つ間は、その旨",
      { endsAt: NOW, isBuyNowPending: true },
      "即時購入の結果を待っています",
    ],
  ] as const)("%sを表示する", (_, overrides, expected) => {
    render(
      <RemainingTime
        endsAt="2026-07-20T00:00:00Z"
        startsAt="2026-07-01T00:00:00Z"
        status="OPEN"
        {...overrides}
      />,
    );
    expect(document.body.textContent).toBe(expected);
  });

  it("時間が過ぎると、表示を進める", () => {
    render(
      <RemainingTime endsAt="2026-07-11T12:02:00Z" startsAt="2026-07-01T00:00:00Z" status="OPEN" />,
    );
    expect(screen.getByText("残り2分")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(61_000);
    });
    expect(screen.getByText("残り1分未満")).toBeTruthy();
  });
});
