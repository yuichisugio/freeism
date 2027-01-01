/** @see ./units.ts */
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { FetchError } from "./client.ts";
import { CommandError } from "./command.ts";
import { openDatabase, upsert } from "./database.ts";
import {
  addUnits,
  coverageAt,
  finishedMonths,
  finishRound,
  monthlyCoverage,
  monthRound,
  namedCoverage,
  roundCoverage,
  runUnits,
  startRound,
  tagOrDayCoverage,
  unfinishedUnits,
  unreadNamed,
  unreadUnits,
  type Round,
  type Status,
  type Unit,
} from "./units.ts";

const at = (text: string) => new Date(text);
const open = () => openDatabase(":memory:", new URL("./schema.sql", import.meta.url));
const now = () => at("2026-12-10T00:00:00Z");

// 飛ばした単位の行が、テストの出力に混ざらないようにする。
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** 読み終えた単位の名前を返す。 */
function finished(db: DatabaseSync) {
  return db
    .prepare("SELECT name FROM units WHERE fetched_at IS NOT NULL ORDER BY name")
    .all()
    .map((row) => row.name);
}

/**
 * 回を始めて、authorの単位を読む。
 * 指定がなければ、どの単位も成功する。
 */
function run(
  db: DatabaseSync,
  options: {
    round?: Round;
    unread?: () => Unit[];
    concurrency?: number;
    fetch?: (unit: Unit) => Promise<unknown>;
    save?: (unit: Unit) => Status;
  } = {},
) {
  const round = options.round ?? startRound(db, now());
  return runUnits(db, {
    label: "テスト",
    unread: options.unread ?? (() => unreadUnits(db, ["author"], round)),
    concurrency: options.concurrency ?? 1,
    now,
    fetch: options.fetch ?? (async () => null),
    save: options.save ?? (() => "done"),
  });
}

/** authorの単位を足して読み、"bad"を含む名前は失敗させる。 */
function runAll(db: DatabaseSync, names: string[], read: string[] = []) {
  addUnits(db, "author", names);
  return run(db, {
    fetch: async ({ name }) => {
      read.push(name);
      if (name.includes("bad")) throw new FetchError(`${name}を取得できませんでした`);
    },
  });
}

describe("回", () => {
  it("月をまたいで終わった回は、始めた月の前の月までを足りるとみなす", () => {
    const db = open();
    const round = startRound(db, at("2026-12-31T23:00:00Z"));
    finishRound(db, round, at("2027-01-01T03:00:00Z"));
    expect(roundCoverage(db).all).toEqual({ from: "", to: "2026-11" });
    expect(startRound(db, at("2027-01-01T04:00:00Z")).id).not.toBe(round.id);
  });

  it("終わっていない回は、月が変わっても続ける", () => {
    const db = open();
    const round = startRound(db, at("2026-12-10T00:00:00Z"));
    expect(startRound(db, at("2027-01-10T00:00:00Z"))).toEqual(round);
    expect(startRound(db, at("2027-02-10T00:00:00Z"))).toEqual(round);
    expect(roundCoverage(db).all).toBeUndefined();
  });

  it("終わった回は、同じ月なら続ける", () => {
    const db = open();
    const round = startRound(db, at("2026-12-10T00:00:00Z"));
    finishRound(db, round, at("2026-12-11T00:00:00Z"));
    expect(startRound(db, at("2026-12-20T00:00:00Z"))).toEqual({
      ...round,
      finishedAt: "2026-12-11T00:00:00.000Z",
    });
  });

  it("読み直しを始める日時より前に始めた回は、終わっていなくても、新しい回にする", () => {
    const db = open();
    const first = startRound(db, at("2026-12-10T00:00:00Z"));
    const refreshBefore = "2026-12-20T00:00:00.000Z";
    const second = startRound(db, at("2026-12-20T09:00:00Z"), refreshBefore);
    expect(second.id).not.toBe(first.id);
    expect(startRound(db, at("2026-12-21T00:00:00Z"), refreshBefore)).toEqual(second);
  });

  it("新しい回の途中でも、前の回で足りる月を返す", () => {
    const db = open();
    finishRound(db, startRound(db, at("2026-12-10T00:00:00Z")), at("2026-12-11T00:00:00Z"));
    startRound(db, at("2027-01-10T00:00:00Z"));
    expect(roundCoverage(db).all).toEqual({ from: "", to: "2026-11" });
  });
});

describe("coverageAt", () => {
  it("読んだ日時の前の月までを、終わったとみなす", () => {
    const coverage = coverageAt("2026-12-31T00:00:00.000Z");
    expect(coverage.all).toEqual({ from: "", to: "2026-11" });
    expect(coverage.missing("2026-11", "2026-12")).toEqual(["2026-12"]);
  });

  it("読んだ日時がなければ、どの月も足りないとみなす", () => {
    const coverage = coverageAt(undefined);
    expect(coverage.all).toBeUndefined();
    expect(coverage.missing("2026-10", "2026-11")).toEqual(["2026-10", "2026-11"]);
  });
});

describe("roundCoverage", () => {
  it("回を始めた月より前の月を、終わったとみなす", () => {
    const db = open();
    finishRound(db, startRound(db, at("2026-12-10T00:00:00Z")), at("2026-12-11T00:00:00Z"));
    const coverage = roundCoverage(db);
    expect(coverage.missing("2026-10", "2026-11")).toEqual([]);
    expect(coverage.missing("2026-10", "2027-01")).toEqual(["2026-12", "2027-01"]);
    expect(coverage.missing("2027-02", "2027-03")).toEqual(["2027-02", "2027-03"]);
  });

  it("最後まで終わった回がなければ、すべての月が足りない", () => {
    expect(roundCoverage(open()).missing("2026-10", "2026-11")).toEqual(["2026-10", "2026-11"]);
  });
});

/** 単位を、読んだ日時と一緒に足す。 */
function addRead(db: DatabaseSync, kind: string, units: Record<string, string | null>) {
  for (const [name, fetchedAt] of Object.entries(units)) {
    upsert(db, "units", { kind, name, status: fetchedAt && "done", fetched_at: fetchedAt });
  }
}

describe("namedCoverage", () => {
  it("すべて読んでいれば、いちばん古く読んだ日時の前の月までを、終わったとみなす", () => {
    const db = open();
    addRead(db, "tag", { a: "2026-12-03T00:00:00.000Z", b: "2026-11-03T00:00:00.000Z" });
    expect(namedCoverage(db, "tag", ["a", "b"]).all).toEqual({ from: "", to: "2026-10" });
    expect(namedCoverage(db, "tag", ["a", "a"]).all).toEqual({ from: "", to: "2026-11" });
  });

  it("読んでいない名前があるか、名前が1つもなければ、どの月も足りない", () => {
    const db = open();
    addRead(db, "tag", { a: "2026-12-03T00:00:00.000Z", b: null });
    addRead(db, "item", { c: "2026-12-03T00:00:00.000Z" });
    for (const names of [["a", "b"], ["a", "c"], []]) {
      expect(namedCoverage(db, "tag", names).all).toBeUndefined();
      expect(namedCoverage(db, "tag", names).missing("2026-10", "2026-10")).toEqual(["2026-10"]);
    }
  });
});

describe("monthlyCoverage", () => {
  it("その月の単位をすべて読んだ月だけを、終わったとみなす", () => {
    const db = open();
    const readAt = "2026-12-03T00:00:00.000Z";
    addRead(db, "day", { "2026-09-01": readAt, "2026-09-02": readAt });
    addRead(db, "day", { "2026-10-01": readAt, "2026-10-02": null });
    addRead(db, "month", { "2026-11": readAt });
    expect(finishedMonths(db)).toEqual(["2026-09"]);
    expect(finishedMonths(db, "month")).toEqual(["2026-11"]);

    const { all, missing } = monthlyCoverage(db, "day", "2011-09");
    expect(all).toEqual({ from: "2011-09", to: "2026-10" });
    expect(missing("2026-08", "2026-10")).toEqual(["2026-08", "2026-10"]);
    expect(monthlyCoverage(open(), "day", "2011-09").all).toBeUndefined();
  });
});

describe("tagOrDayCoverage", () => {
  const of = (db: DatabaseSync, names: string[]) => tagOrDayCoverage(db, names, "2026-08");

  it("タグか日ごとの取得のどちらかで終わった月を、足りるとみなす", () => {
    const db = open();
    addRead(db, "tag", { hono: "2026-10-03T00:00:00.000Z" });
    addRead(db, "day", { "2026-11-01": "2026-12-03T00:00:00.000Z" });
    const { all, missing } = of(db, ["hono"]);
    expect(all).toEqual({ from: "", to: "2026-09" });
    expect(missing("2026-08", "2026-11")).toEqual(["2026-10"]);
    expect(of(db, []).all).toBeUndefined();
    expect(of(db, []).missing("2026-09", "2026-11")).toEqual(["2026-09", "2026-10"]);
  });

  it("日ごとの取得が最初の月から続いていれば、続いている月までを全期間とする", () => {
    const db = open();
    const readAt = "2026-12-03T00:00:00.000Z";
    addRead(db, "day", { "2026-08-01": readAt, "2026-09-01": readAt, "2026-11-01": readAt });
    expect(of(db, ["hono"])).toMatchObject({ all: { from: "2026-08", to: "2026-09" } });
  });

  it("前に読んだタグの次の月から、日ごとの取得が続いていれば、その最後の月までを全期間とする", () => {
    const db = open();
    addRead(db, "tag", { hono: "2026-10-03T00:00:00.000Z" });
    const readAt = "2027-01-03T00:00:00.000Z";
    addRead(db, "day", { "2026-10-01": readAt, "2026-11-01": readAt });
    expect(of(db, ["hono"]).all).toEqual({ from: "", to: "2026-11" });
  });
});

describe("unreadNamed", () => {
  it("指定した名前だけを足して、読んでいないものを渡した順に返す", () => {
    const db = open();
    addRead(db, "tag", { a: "2026-11-30T00:00:00.000Z", z: null });
    const names = (units: Unit[]) => units.map(({ name }) => name);
    expect(names(unreadNamed(db, "tag", ["c", "b", "a"])())).toEqual(["c", "b"]);
    expect(names(unreadNamed(db, "tag", ["c", "a"], monthRound(now()))())).toEqual(["c", "a"]);
  });
});

describe("monthRound", () => {
  it("今月に読んだものは残し、先月までに読んだものを読み直す", () => {
    const db = open();
    addRead(db, "tag", { a: "2026-11-30T23:59:59.999Z", b: "2026-12-01T00:00:00.000Z" });
    const names = unreadUnits(db, ["tag"], monthRound(now())).map(({ name }) => name);
    expect(names).toEqual(["a"]);
  });

  it("読み直しを始める日時が今月なら、それより前に読んだものも読み直す", () => {
    expect(monthRound(now(), "2026-12-05T00:00:00.000Z").startedAt).toBe(
      "2026-12-05T00:00:00.000Z",
    );
    expect(monthRound(now(), "2026-11-05T00:00:00.000Z")).toEqual(monthRound(now()));
  });
});

describe("unreadUnits", () => {
  it("回がなければ一度も読んでいない単位だけを、あれば回より前に読んだ単位も返す", async () => {
    const db = open();
    addUnits(db, "author", ["a"]);
    await run(db);
    addUnits(db, "author", ["b"]);
    addUnits(db, "topic", ["t"]);
    const later = { id: 2, startedAt: "2027-01-01T00:00:00.000Z", finishedAt: null };
    const names = (round?: Round) => unreadUnits(db, ["author"], round).map(({ name }) => name);
    expect(names()).toEqual(["b"]);
    expect(names(later)).toEqual(["a", "b"]);
  });
});

describe("unfinishedUnits", () => {
  it("最後まで終わった回がなければ、すべて返す", async () => {
    const db = open();
    addUnits(db, "author", ["a"]);
    await run(db);
    expect(unfinishedUnits(db, "author", ["a", "b"])).toEqual(["a", "b"]);
  });

  it("最後まで終わった回で読んでいないものを返し、次の回の途中でも変えない", async () => {
    const db = open();
    const round = startRound(db, now());
    addUnits(db, "author", ["a"]);
    await run(db, { round });
    finishRound(db, round, now());
    addUnits(db, "author", ["b"]);
    startRound(db, at("2027-01-10T00:00:00Z"));
    expect(unfinishedUnits(db, "author", ["a", "b", "c"])).toEqual(["b", "c"]);
    expect(unfinishedUnits(db, "topic", ["a"])).toEqual(["a"]);
  });
});

describe("runUnits", () => {
  it("取得の途中で増えた単位も読む", async () => {
    const db = open();
    addUnits(db, "author", ["a"]);
    await run(db, {
      concurrency: 2,
      save: ({ name }) => {
        if (name === "a") addUnits(db, "author", ["b"]);
        return "done";
      },
    });
    expect(finished(db)).toEqual(["a", "b"]);
  });

  it("指定した種類だけを読み、見られない単位も終える", async () => {
    const db = open();
    addUnits(db, "author", ["a"]);
    addUnits(db, "topic", ["t"]);
    await run(db, { save: () => "unavailable" });
    expect(db.prepare("SELECT name, status FROM units ORDER BY name").all()).toEqual([
      { name: "a", status: "unavailable" },
      { name: "t", status: null },
    ]);
  });

  it("unreadが返さない単位は読まない", async () => {
    const db = open();
    addUnits(db, "author", ["a", "b"]);
    await run(db, {
      unread: () => unreadUnits(db, ["author"]).filter(({ name }) => name === "b"),
    });
    expect(finished(db)).toEqual(["b"]);
  });

  it("保存に失敗した単位は、データも記録も残さずに投げる", async () => {
    const db = open();
    addUnits(db, "author", ["a"]);
    await expect(
      run(db, {
        save: () => {
          upsert(db, "units", { kind: "article", name: "x" });
          throw new Error("保存に失敗");
        },
      }),
    ).rejects.toThrow("保存に失敗");
    expect(db.prepare("SELECT name, status, fetched_at FROM units").all()).toEqual([
      { name: "a", status: null, fetched_at: null },
    ]);
  });

  it("1つの単位がFetchErrorになっても、ほかを読み終えて、その単位を返す", async () => {
    const db = open();
    expect(await runAll(db, ["a", "bad", "c"])).toEqual(["author bad"]);
    expect(finished(db)).toEqual(["a", "c"]);
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      "テスト: author badを飛ばします: badを取得できませんでした",
    );
  });

  it("5つ続けてFetchErrorになったら止まる", async () => {
    const db = open();
    const read: string[] = [];
    const names = ["bad1", "bad2", "bad3", "bad4", "bad5", "c"];
    await expect(runAll(db, names, read)).rejects.toThrow(CommandError);
    expect(read).toEqual(names.slice(0, 5));
  });

  it("成功を挟めば、FetchErrorが5つ以上でも最後まで読む", async () => {
    const db = open();
    // 単位は名前の順に読むため、番号を先頭に付けて並びを決める。
    const names = ["1bad", "2bad", "3bad", "4bad", "5ok", "6bad"];
    expect(await runAll(db, names)).toHaveLength(5);
  });

  it("FetchError以外が投げられたら、動いているものを保存してから投げる", async () => {
    const db = open();
    addUnits(db, "author", ["a", "b", "c"]);
    const read: string[] = [];
    await expect(
      run(db, {
        concurrency: 2,
        fetch: async ({ name }) => {
          read.push(name);
          if (name === "a") throw new CommandError("止めます");
          await new Promise((resolve) => setTimeout(resolve, 5));
        },
      }),
    ).rejects.toThrow("止めます");
    expect(read).toEqual(["a", "b"]);
    expect(finished(db)).toEqual(["b"]);
  });

  it("同時に読む数を守る", async () => {
    const db = open();
    addUnits(db, "author", ["a", "b", "c", "d", "e"]);
    let active = 0;
    let peak = 0;
    await run(db, {
      concurrency: 2,
      fetch: async () => {
        peak = Math.max(peak, ++active);
        await new Promise((resolve) => setTimeout(resolve, 1));
        active--;
      },
    });
    expect(peak).toBe(2);
    expect(finished(db)).toHaveLength(5);
  });

  it("読み終えた単位は、動かし直しても読まない", async () => {
    const db = open();
    await runAll(db, ["a", "bad"]);
    const read: string[] = [];
    await runAll(db, ["a", "bad"], read);
    expect(read).toEqual(["bad"]);
  });

  it("新しい回では、前の回で読んだ単位も読み直す", async () => {
    const db = open();
    await runAll(db, ["a"]);
    const read: string[] = [];
    await run(db, {
      round: { id: 2, startedAt: "2027-01-01T00:00:00.000Z", finishedAt: null },
      fetch: async ({ name }) => read.push(name),
    });
    expect(read).toEqual(["a"]);
  });
});
