/** @see ./crawl.ts */
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { openDatabase } from "../common/database.ts";
import type { Period } from "../common/period.ts";
import { stopAfter } from "../common/testing.ts";
import type { QiitaItem } from "./api.ts";
import { crawlQiita, dayUnits } from "./crawl.ts";
import { qiitaSource } from "./source.ts";
import { fakeQiita, type FakeQiita, item } from "./testing.ts";

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

// --------------------------------------------------
// 実行と読み取り
// --------------------------------------------------

const NOW = new Date("2011-12-10T00:00:00Z");
const month = (from: string, to = from): Period => ({ all: false, from, to });
const open = () => openDatabase(":memory:", new URL("./schema.sql", import.meta.url));

/**
 * 偽のQiitaを読み、受けたURLを返す。
 * limitがあれば、その回数の通信のあとで中断する。
 */
async function crawl(
  db: DatabaseSync,
  data: FakeQiita,
  {
    period = month("2011-10"),
    limit = Infinity,
    now = NOW,
    refreshBefore,
  }: { period?: Period; limit?: number; now?: Date; refreshBefore?: string } = {},
): Promise<string[]> {
  const { fetch, requests } = fakeQiita(data);
  const client = createClient({ requestsPerSecond: 1e6, fetch, sleep: async () => {} });
  try {
    await crawlQiita({
      db,
      client: stopAfter(client, limit),
      period,
      refreshBefore,
      now: () => now,
    });
  } catch (error) {
    if ((error as Error).message !== "中断") throw error;
  }
  return requests;
}

/** 保存した記事のIDを、先頭の0を除いて返す。 */
const idsOf = (db: DatabaseSync) =>
  db
    .prepare("SELECT id FROM articles ORDER BY id")
    .all()
    .map(({ id }) => (id as string).replace(/^0+/, ""));

/** 表の中身をすべて返す。 */
const dump = (db: DatabaseSync) =>
  ["articles", "article_topics", "authors", "units"].map((table) =>
    db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all(),
  );

/** 検索した日（日本時間）を、読んだ順に返す。 */
const searchedDays = (requests: string[]) =>
  requests.flatMap(
    (url) => /created:>=(\S+)/.exec(new URL(url).searchParams.get("query") ?? "")?.[1] ?? [],
  );

/** 1件ずつ読んだ記事のIDを返す。 */
const readItems = (requests: string[]) =>
  requests.flatMap((url) => /\/items\/0*(\w+)$/.exec(url)?.[1] ?? []);

// --------------------------------------------------
// 月ごとの取得
// --------------------------------------------------

describe("月ごとの取得", () => {
  it("1か月を、日本時間の1日から翌月1日までの日に分ける", () => {
    const units = dayUnits("2026-11");
    expect(units).toHaveLength(31);
    expect([units[0], units.at(-1)]).toEqual(["2026-11/2026-11-01", "2026-11/2026-12-01"]);
    expect(dayUnits("2026-12").at(-1)).toBe("2026-12/2027-01-01");
  });

  it("UTCでその月に入る記事だけを保存する", async () => {
    const db = open();
    await crawl(db, {
      items: [
        item("a", "2011-10-01T08:59:59+09:00"),
        item("b", "2011-10-01T09:00:00+09:00"),
        item("c", "2011-11-01T08:59:59+09:00"),
        item("d", "2011-11-01T09:00:00+09:00"),
      ],
    });
    expect(idsOf(db)).toEqual(["b", "c"]);
  });

  it("残す項目を、評価と同じ列の名前で保存する", async () => {
    const db = open();
    await crawl(db, {
      items: [
        item("a", "2011-10-03T12:00:00+09:00", {
          title: "Honoで作る",
          updated_at: "2011-10-04T12:00:00+09:00",
          likes_count: 9,
          stocks_count: 3,
          comments_count: 2,
          slide: true,
          organization_url_name: "example",
          tags: [{ name: "Next.js" }, { name: "日本語" }],
          user: { id: "bob", permanent_id: 7, github_login_name: "bob-gh" },
        }),
      ],
    });
    expect(db.prepare("SELECT * FROM articles").all()).toEqual([
      {
        id: "0000000000000000000a",
        url: "https://qiita.com/bob/items/0000000000000000000a",
        title: "Honoで作る",
        username: "bob",
        user_id: 7,
        organization: "example",
        slide: 1,
        published_at: "2011-10-03T03:00:00Z",
        updated_at: "2011-10-04T03:00:00Z",
        liked_count: 9,
        stocks_count: 3,
        comments_count: 2,
        fetched_at: NOW.toISOString(),
      },
    ]);
    expect(db.prepare("SELECT topic FROM article_topics ORDER BY topic").all()).toEqual([
      { topic: "next.js" },
      { topic: "日本語" },
    ]);
    expect(db.prepare("SELECT * FROM authors").all()).toEqual([
      { username: "bob", github_username: "bob-gh" },
    ]);
  });

  it("本文、表示名、自己紹介を保存しない", async () => {
    const db = open();
    await crawl(db, { items: [item("a", "2011-10-03T00:00:00Z")] });
    expect(idsOf(db)).toEqual(["a"]);
    expect(JSON.stringify(dump(db))).not.toContain("捨てる");
  });

  it("空のGitHub名は、ないものとして保存する", async () => {
    const db = open();
    const user = { id: "bob", permanent_id: 1, github_login_name: "" };
    await crawl(db, { items: [item("a", "2011-10-03T00:00:00Z", { user })] });
    expect(db.prepare("SELECT github_username FROM authors").get()).toEqual({
      github_username: null,
    });
  });

  it("100件を超える日を、最後のページまで読む", async () => {
    const db = open();
    const items = Array.from({ length: 201 }, (_, index) =>
      item(String(index + 1), "2011-10-03T00:00:00Z"),
    );
    const requests = await crawl(db, { items });
    expect(idsOf(db)).toHaveLength(201);
    expect(searchedDays(requests).filter((day) => day === "2011-10-03")).toHaveLength(3);
  });

  it("1日が10,000件を超えたら、エラーで止まる", async () => {
    const client = createClient({
      requestsPerSecond: 1e6,
      fetch: async () => Response.json([], { headers: { "Total-Count": "10001" } }),
    });
    const crawling = crawlQiita({ db: open(), client, period: month("2011-10"), now: () => NOW });
    await expect(crawling).rejects.toThrow(/2011-10-01.*10001件/);
  });

  it("総件数のない応答は、エラーで止まる", async () => {
    const client = createClient({ requestsPerSecond: 1e6, fetch: async () => Response.json([]) });
    const crawling = crawlQiita({ db: open(), client, period: month("2011-10"), now: () => NOW });
    await expect(crawling).rejects.toThrow(CommandError);
  });
});

// --------------------------------------------------
// 再開と読み直し
// --------------------------------------------------

describe("再開と読み直し", () => {
  const data: FakeQiita = {
    items: [
      item("a", "2011-09-30T23:00:00Z"),
      item("b", "2011-10-15T00:00:00Z", { tags: [{ name: "Ruby" }] }),
      item("c", "2011-10-31T23:00:00Z"),
      item("e", "2011-11-20T00:00:00Z"),
    ],
    unlisted: [item("d", "2011-10-20T00:00:00Z")],
  };

  it.each([1, 20, 95, 101])(
    "%d回の通信で中断しても、止めなかったときと同じ中身になる",
    async (limit) => {
      const straight = open();
      const requests = await crawl(straight, data, { period: { all: true } });
      expect(requests.length).toBeGreaterThan(limit);

      const db = open();
      const first = await crawl(db, data, { period: { all: true }, limit });
      const rest = await crawl(db, data, { period: { all: true } });
      expect(dump(db)).toEqual(dump(straight));
      // 読み終えた日は読み直さない。
      expect(rest.length).toBeLessThan(requests.length);
      expect(first).toHaveLength(limit);
    },
  );

  it("全期間を途中で止めたあとに1か月を指定すると、その月だけを読む", async () => {
    const db = open();
    await crawl(db, data, { period: { all: true }, limit: 3 });
    const requests = await crawl(db, data, { period: month("2011-11") });
    expect(searchedDays(requests)).toEqual(dayUnits("2011-11").map((name) => name.slice(8)));
  });

  it("終わった月は、読み直さない", async () => {
    const db = open();
    await crawl(db, data);
    expect(await crawl(db, data)).toEqual([]);
  });

  it("読み直しでは、指定した月だけを、途中で止めても続きから読み、数を新しくする", async () => {
    const db = open();
    const at = ["2011-10-15T00:00:00Z", "2011-11-15T00:00:00Z"];
    const items = (likes: number) =>
      at.map((time, index) => item(String(index), time, { likes_count: likes }));
    const both = month("2011-10", "2011-11");
    await crawl(db, { items: items(1) }, { period: both });

    const options = {
      period: month("2011-10"),
      now: new Date("2011-12-20T00:00:00Z"),
      refreshBefore: "2011-12-15T00:00:00.000Z",
    };
    const requests = [
      ...(await crawl(db, { items: items(5) }, { ...options, limit: 10 })),
      ...(await crawl(db, { items: items(5) }, options)),
    ];
    expect(searchedDays(requests)).toEqual(dayUnits("2011-10").map((name) => name.slice(8)));
    expect(await crawl(db, { items: items(9) }, options)).toEqual([]);
    const likes = db.prepare("SELECT liked_count AS likes FROM articles ORDER BY published_at");
    expect(likes.all().map((row) => row.likes)).toEqual([5, 1]);
  });

  it("全期間の読み直しでは、前の月に読んだサイトマップの単位を読まない", async () => {
    const db = open();
    const all: Period = { all: true };
    await crawl(db, data, { period: all, now: new Date("2011-11-05T00:00:00Z") });
    await crawl(db, data, { period: all, now: new Date("2011-12-05T00:00:00Z") });
    const requests = await crawl(db, data, {
      period: all,
      now: new Date("2011-12-06T00:00:00Z"),
      refreshBefore: "2011-12-05T12:00:00.000Z",
    });
    expect(requests.filter((url) => url.endsWith("/sitemap.xml.gz"))).toHaveLength(1);
  });

  it("読み直した記事のタグが減っていたら、古いタグを残さない", async () => {
    const db = open();
    const at = "2011-10-15T00:00:00Z";
    await crawl(db, { items: [item("a", at, { tags: [{ name: "Ruby" }, { name: "Rails" }] })] });
    db.exec("UPDATE units SET fetched_at = NULL");
    await crawl(db, { items: [item("a", at, { tags: [{ name: "Ruby" }] })] });
    expect(db.prepare("SELECT topic FROM article_topics").all()).toEqual([{ topic: "ruby" }]);
  });
});

// --------------------------------------------------
// 検索から漏れた記事
// --------------------------------------------------

describe("検索から漏れた記事", () => {
  const all: Period = { all: true };
  const listed: QiitaItem[] = [
    item("a", "2011-10-03T00:00:00Z"),
    // 今月の記事は、月が終わるまで保存しない。
    item("b", "2011-12-05T00:00:00Z"),
    item("c", "2011-12-01T00:00:00Z"),
  ];
  const deleted = "f".repeat(20);

  it("サイトマップとの差だけを1件ずつ読み、今月の記事は読まない", async () => {
    const db = open();
    const unlisted = [item("d", "2011-10-20T00:00:00Z")];
    const requests = await crawl(
      db,
      { items: listed, unlisted, deleted: [deleted] },
      { period: all },
    );
    expect(readItems(requests).toSorted()).toEqual(["d", deleted]);
    expect(idsOf(db)).toEqual(["a", "d"]);
    expect(
      db.prepare("SELECT name, status FROM units WHERE kind = 'article' ORDER BY name").all(),
    ).toEqual([
      { name: "0000000000000000000d", status: "done" },
      { name: deleted, status: "unavailable" },
    ]);
    expect(console.log).toHaveBeenCalledWith(
      "Qiitaの取得が終わりました。記事: 2件\n見られなかった単位: article 1件",
    );
  });

  it("月を指定した取得では、照合しない", async () => {
    const requests = await crawl(open(), { items: listed, deleted: [deleted] });
    expect(requests.some((url) => url.includes("sitemap"))).toBe(false);
  });

  it("読めない日があれば、照合に進まずに、読めなかった日を表示して終わる", async () => {
    const db = open();
    const data: FakeQiita = { items: listed, failing: ["2011-10-03"] };
    const crawling = crawl(db, data, { period: all });
    await expect(crawling).rejects.toThrow(/day 2011-10\/2011-10-03/);
    expect(db.prepare("SELECT COUNT(*) AS count FROM units WHERE kind <> 'day'").get()).toEqual({
      count: 0,
    });
    expect(qiitaSource.coverage(db).missing("2011-09", "2011-11")).toEqual(["2011-10"]);
  });

  it("サイトマップから記事を1件も取れなければ、エラーで止まる", async () => {
    await expect(crawl(open(), {}, { period: all })).rejects.toThrow(/サイトマップ/);
  });
});

// --------------------------------------------------
// 終わっている期間
// --------------------------------------------------

describe("qiitaSource.coverage", () => {
  it("日がすべてそろった月だけを、終わったとみなす", async () => {
    const db = open();
    await crawl(db, {}, { period: month("2011-09") });
    await crawl(db, {}, { period: month("2011-10"), limit: 5 });
    await crawl(db, {}, { period: month("2011-11") });
    const coverage = qiitaSource.coverage(db);
    expect(coverage.all).toEqual({ from: "2011-09", to: "2011-11" });
    expect(coverage.missing("2011-09", "2011-12")).toEqual(["2011-10", "2011-12"]);
  });

  it("全期間の取得が途中なら、残りの月を足りないとみなす", async () => {
    const db = open();
    await crawl(db, {}, { period: { all: true }, limit: 40 });
    const { all, missing } = qiitaSource.coverage(db);
    expect(all).toEqual({ from: "2011-09", to: "2011-11" });
    expect(missing(all!.from, all!.to)).toEqual(["2011-10", "2011-11"]);
  });

  it("取得を始めていなければ、全期間の月を返さない", () => {
    const coverage = qiitaSource.coverage(open());
    expect(coverage.all).toBeUndefined();
    expect(coverage.missing("2011-09", "2011-09")).toEqual(["2011-09"]);
  });
});
