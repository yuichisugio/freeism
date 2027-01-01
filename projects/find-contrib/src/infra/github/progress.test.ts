/** @see ./progress.ts */
import { describe, expect, it } from "vite-plus/test";

import { catchUp, CONNECTIONS, isCovered, pendingConnections, startRead } from "./progress.ts";

const november = { from: "2026-11", to: "2026-11" };
const december = { from: "2026-12", to: "2026-12" };

describe("isCovered", () => {
  const range = { from: "2026-11", readAt: "2026-12-10T00:00:00.000Z" };

  it("読んだ最初の月から、読んだ時点までに終わった月だけを、足りているとみなす", () => {
    expect(isCovered(range, november)).toBe(true);
    expect(isCovered(range, { from: "2026-10", to: "2026-11" })).toBe(false);
    expect(isCovered(range, december)).toBe(false);
    expect(isCovered(undefined, november)).toBe(false);
  });

  it("月が変わった時刻に読んだものは、前の月に足りる", () => {
    const readAt = "2026-12-01T00:00:00.000Z";
    expect(isCovered({ from: "2026-11", readAt }, november)).toBe(true);
    expect(isCovered({ from: "2026-11", readAt: "2026-11-30T23:59:59.999Z" }, november)).toBe(
      false,
    );
  });

  it("最初から読んだものは、全期間に足りる", () => {
    const all = { from: "", to: "2026-11" };
    expect(isCovered({ ...range, from: "" }, all)).toBe(true);
    expect(isCovered(range, all)).toBe(false);
  });
});

describe("startRead", () => {
  const now = "2027-01-05T00:00:00.000Z";

  it("初めてなら、更新は期間の最初の月、コミットはその31日前から読む", () => {
    expect(startRead(undefined, "2026-11", now)).toMatchObject({
      from: "2026-11",
      readAt: now,
      updatedSince: "2026-10-31T23:00:00Z",
      committedSince: "2026-10-01T00:00:00Z",
      cursors: {},
    });
  });

  it("全期間なら、止める日時を置かない", () => {
    expect(startRead(undefined, "", now)).toMatchObject({
      from: "",
      updatedSince: "",
      committedSince: "",
    });
  });

  it("前に読んだ月から後なら、前に読んだ時点から、更新は1時間、コミットは31日さかのぼる", () => {
    const range = { from: "2026-11", readAt: "2026-12-10T12:00:00.000Z" };
    expect(startRead(range, "2026-12", now)).toMatchObject({
      from: "2026-11",
      readAt: now,
      updatedSince: "2026-12-10T11:00:00Z",
      committedSince: "2026-11-09T12:00:00Z",
    });
  });

  it("前に読んだ月より古い月なら、その月から読み直す", () => {
    const range = { from: "2026-11", readAt: "2026-12-10T12:00:00.000Z" };
    expect(startRead(range, "2026-09", now)).toMatchObject({
      from: "2026-09",
      updatedSince: "2026-08-31T23:00:00Z",
    });
  });
});

describe("catchUp", () => {
  const progress = {
    ...startRead(undefined, "2026-11", "2026-12-10T00:00:00.000Z"),
    pages: 2,
    cursors: Object.fromEntries(CONNECTIONS.map((name) => [name, null])),
  };

  it("2ページ以上読んだら、始めたあとの更新だけを、もう一度読む", () => {
    const more = catchUp(progress, "2026-12-10T00:30:00.000Z")!;
    expect(more).toMatchObject({
      from: "2026-11",
      readAt: "2026-12-10T00:00:00.000Z",
      startedAt: "2026-12-10T00:30:00.000Z",
      updatedSince: "2026-12-09T23:59:00Z",
      committedSince: progress.committedSince,
      pages: 0,
    });
    // ほかの一覧は、増えた分が先頭に入るだけなので、抜けない。
    expect(pendingConnections(more, "")).toEqual(["pullRequests", "issues", "discussions"]);
  });

  it("読み足しに1分以上かかったときだけ、もう一度読み足す", () => {
    const more = { ...catchUp(progress, "2026-12-10T00:30:00.000Z")!, pages: 2 };
    expect(catchUp(more, "2026-12-10T00:30:59.000Z")).toBeUndefined();
    expect(catchUp(more, "2026-12-10T00:31:00.000Z")).toMatchObject({
      updatedSince: "2026-12-10T00:29:00Z",
    });
  });

  it("1ページで済んでいれば、読み足さない", () => {
    expect(catchUp({ ...progress, pages: 1 }, "2026-12-10T00:30:00.000Z")).toBeUndefined();
  });
});
