/** @see ./crawl.ts */
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { openDatabase } from "../common/database.ts";
import { target } from "../common/testing.ts";
import { stopReason } from "./api.ts";
import { crawlStackOverflow } from "./crawl.ts";
import { coverage, fetchCommand } from "./source.ts";
import { answer, fakeStackOverflow, type FakeStackOverflow, question } from "./testing.ts";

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

const month = { all: false, from: "2026-11", to: "2026-11" } as const;
const open = () => openDatabase(":memory:", new URL("./schema.sql", import.meta.url));

/** 偽のStack Overflowを読み、受けたURLと、待った時間を返す。 */
async function crawl(
  db: DatabaseSync,
  data: FakeStackOverflow,
  {
    tags,
    key,
    now = "2026-12-05T00:00:00Z",
    refreshBefore,
  }: { tags?: string[]; key?: string; now?: string; refreshBefore?: string } = {},
): Promise<{ requests: URL[]; waits: number[] }> {
  const { fetch, requests } = fakeStackOverflow(data);
  const waits: number[] = [];
  let time = 0;
  const client = createClient({
    requestsPerSecond: 1e6,
    stopReason,
    fetch,
    now: () => time,
    sleep: async (ms) => {
      waits.push(ms);
      time += ms;
    },
  });
  await crawlStackOverflow({
    db,
    client,
    scope: tags ? { tags } : month,
    key,
    refreshBefore,
    now: () => new Date(now),
  });
  return { requests, waits };
}

const answerIds = (db: DatabaseSync) =>
  db
    .prepare("SELECT id FROM answers ORDER BY id")
    .all()
    .map(({ id }) => id as number);

/** 読み終えた単位の数を返す。 */
const finishedCount = (db: DatabaseSync) =>
  db.prepare("SELECT COUNT(fetched_at) AS count FROM units").get()!.count as number;

const tagged = (...stackOverflowTags: string[]) => target({ stackOverflowTags });

// --------------------------------------------------
// 月のすべての回答
// --------------------------------------------------

describe("月のすべての回答", () => {
  it("月に書かれた回答と、その質問のタグと質問者を保存する", async () => {
    const db = open();
    const questions = [
      question(10, "2020-01-01T00:00:00Z", {
        tags: ["typescript", "Hono"],
        answers: [
          answer(11, "2026-11-01T00:00:00Z", { score: 3, is_accepted: true }),
          answer(12, "2026-11-30T23:59:59Z", { score: -2, owner: { display_name: "退会した人" } }),
        ],
      }),
      question(20, "2026-11-02T00:00:00Z"),
      question(30, "2026-10-01T00:00:00Z", { answers: [answer(31, "2026-10-31T23:59:59Z")] }),
    ];
    await crawl(db, { questions });

    expect(db.prepare("SELECT * FROM questions").all()).toEqual([
      { id: 10, owner_id: 1, created_at: "2020-01-01T00:00:00Z" },
    ]);
    expect(db.prepare("SELECT tag FROM question_tags ORDER BY tag").all()).toEqual([
      { tag: "hono" },
      { tag: "typescript" },
    ]);
    const saved = { question_id: 10, fetched_at: "2026-12-05T00:00:00.000Z" };
    expect(db.prepare("SELECT * FROM answers ORDER BY id").all()).toEqual([
      {
        ...saved,
        id: 11,
        user_id: 7,
        user_name: "dave",
        score: 3,
        accepted: 1,
        created_at: "2026-11-01T00:00:00Z",
      },
      {
        ...saved,
        id: 12,
        user_id: null,
        user_name: "退会した人",
        score: -2,
        accepted: 0,
        created_at: "2026-11-30T23:59:59Z",
      },
    ]);
    expect(coverage(db).missing("2026-10", "2026-12")).toEqual(["2026-10", "2026-12"]);
  });

  it("読み直しでは、月の回答をもう一度読んで、票を新しくする", async () => {
    const db = open();
    const questions = (score: number) => [
      question(10, "2026-11-01T00:00:00Z", {
        answers: [answer(11, "2026-11-02T00:00:00Z", { score })],
      }),
    ];
    await crawl(db, { questions: questions(1) });
    const options = { now: "2026-12-20T00:00:00Z", refreshBefore: "2026-12-15T00:00:00.000Z" };
    await crawl(db, { questions: questions(5) }, options);
    expect(db.prepare("SELECT score FROM answers").all()).toEqual([{ score: 5 }]);
    expect((await crawl(db, { questions: questions(9) }, options)).requests).toEqual([]);
  });

  it("1日に101件以上あっても、ページの番号を使わずにすべて読む", async () => {
    const db = open();
    const at = (index: number) =>
      new Date(Date.parse("2026-11-03T00:00:00Z") + Math.floor(index / 3) * 1000).toISOString();
    const questions = Array.from({ length: 350 }, (_, index) =>
      question(1000 + index, "2026-11-03T00:00:00Z", { answers: [answer(index + 1, at(index))] }),
    );
    const { requests } = await crawl(db, { questions });
    expect(answerIds(db)).toHaveLength(350);
    expect(requests.some((url) => url.searchParams.has("page"))).toBe(false);
  });

  it("メールアドレスの表示名と、質問者の名前を残さない", async () => {
    const db = open();
    const owner = { user_id: 8, display_name: "someone@example.com" };
    const answers = [answer(11, "2026-11-01T00:00:00Z", { owner })];
    await crawl(db, { questions: [question(10, "2026-11-01T00:00:00Z", { answers })] });
    expect(db.prepare("SELECT user_id, user_name FROM answers").get()).toEqual({
      user_id: 8,
      user_name: "",
    });
    const dump = ["questions", "question_tags", "answers", "units"].map((table) =>
      db.prepare(`SELECT * FROM ${table}`).all(),
    );
    expect(JSON.stringify(dump)).not.toContain("捨てる");
  });

  it("読み直した質問から、消えた回答と外れたタグを消す", async () => {
    const db = open();
    const first = question(10, "2026-11-01T00:00:00Z", {
      tags: ["hono", "bun"],
      answers: [answer(11, "2026-11-01T00:00:00Z"), answer(12, "2026-11-01T00:00:00Z")],
    });
    await crawl(db, { questions: [first] }, { tags: ["hono"] });
    const second = { ...first, tags: ["hono"], answers: first.answers!.slice(0, 1) };
    await crawl(db, { questions: [second] }, { tags: ["hono"], now: "2027-01-01T00:00:00Z" });
    expect(answerIds(db)).toEqual([11]);
    expect(db.prepare("SELECT tag FROM question_tags").all()).toEqual([{ tag: "hono" }]);
  });
});

// --------------------------------------------------
// タグの回答
// --------------------------------------------------

describe("タグの回答", () => {
  const questions = [
    question(10, "2008-09-01T00:00:00Z", { answers: [answer(11, "2026-11-03T00:00:00Z")] }),
    question(20, "2026-12-01T00:00:00Z", { answers: [answer(21, "2026-12-02T00:00:00Z")] }),
    question(30, "2026-11-01T00:00:00Z", {
      tags: ["bun"],
      answers: [answer(31, "2026-11-03T00:00:00Z")],
    }),
  ];

  it("質問の年ごとに、今年までの質問と回答を読む", async () => {
    const db = open();
    const { requests } = await crawl(db, { questions }, { tags: ["hono"] });
    expect(answerIds(db)).toEqual([11, 21]);
    expect(requests).toHaveLength(2026 - 2008 + 1);

    const { all, missing } = coverage(db, tagged("Hono"));
    expect(all).toEqual({ from: "", to: "2026-11" });
    expect(missing("2008-09", "2026-12")).toEqual(["2026-12"]);
    expect(coverage(db, tagged("bun")).all).toBeUndefined();
    expect(coverage(db).missing("2026-11", "2026-11")).toEqual(["2026-11"]);
  });

  it("月が変わったら読み直し、年が変わっても、前に読んだ月は足りるとみなす", async () => {
    const db = open();
    const tags = ["hono"];
    await crawl(db, { questions }, { tags });
    expect((await crawl(db, { questions }, { tags })).requests).toHaveLength(0);
    const next = await crawl(db, { questions }, { tags, now: "2027-01-01T00:00:00Z" });
    expect(next.requests).toHaveLength(2027 - 2008 + 1);
    expect(coverage(db, tagged("hono")).all).toEqual({ from: "", to: "2026-12" });
  });

  it("年が明けてからほかのタグだけを読んでも、前に読んだタグの月は足りるとみなす", async () => {
    const db = open();
    await crawl(db, { questions }, { tags: ["hono"] });
    await crawl(db, { questions }, { tags: ["bun"], now: "2027-01-05T00:00:00Z" });
    expect(coverage(db, tagged("hono")).all).toEqual({ from: "", to: "2026-11" });
    expect(coverage(db, tagged("hono", "bun")).all).toEqual({ from: "", to: "2026-11" });
    expect(coverage(db, tagged("bun")).all).toEqual({ from: "", to: "2026-12" });
  });

  it("別名のタグなら、何も保存せずに、質問に付いている名前を示して止まる", async () => {
    const db = open();
    const next = [
      question(40, "2026-01-01T00:00:00Z", { tags: ["next.js", "hono"] }),
      question(41, "2026-01-02T00:00:00Z", { tags: ["bun", "next.js"] }),
    ];
    const crawling = crawl(
      db,
      { questions: next, synonyms: { nextjs: "next.js" } },
      { tags: ["nextjs"] },
    );
    await expect(crawling).rejects.toThrow(CommandError);
    await expect(crawling).rejects.toThrow(
      /「nextjs」は、別名のタグです。.*正式な名前.*: next\.js$/s,
    );
    expect(db.prepare("SELECT * FROM questions").all()).toEqual([]);
  });

  it("ほかのタグの名前が前に付くタグと、混ざらない", async () => {
    const db = open();
    await crawl(db, { questions }, { tags: ["hono"] });
    expect(coverage(db, tagged("no")).all).toBeUndefined();
    expect(coverage(db, tagged("hono", "c++")).all).toBeUndefined();
  });
});

// --------------------------------------------------
// 回数と待ち
// --------------------------------------------------

describe("回数と待ち", () => {
  const questions = [question(10, "2026-11-01T00:00:00Z")];

  it("回数を使い切ったら、続け方を表示して止まり、動かし直すと残りを読む", async () => {
    const db = open();
    const crawling = crawl(db, { questions, quota: 10 }, { tags: ["hono"] });
    await expect(crawling).rejects.toThrow(CommandError);
    await expect(crawling).rejects.toThrow(/回数を使い切りました.*STACK_EXCHANGE_KEY/s);
    await expect(crawling).rejects.toThrow("1年の質問が3万件を超えるタグ");
    expect(finishedCount(db)).toBe(10);

    const { requests } = await crawl(db, { questions }, { tags: ["hono"] });
    expect(requests).toHaveLength(9);
  });

  it("応答にbackoffがあれば、その秒数だけ次の通信を待つ", async () => {
    const { waits } = await crawl(open(), { questions, backoff: 10 }, { tags: ["hono"] });
    expect(waits.filter((ms) => ms === 10_000)).toHaveLength(18);
  });

  it("キーがあれば、URLに付ける", async () => {
    const { requests } = await crawl(open(), { questions }, { tags: ["c++"], key: "test-key" });
    expect(requests[0]!.searchParams.get("key")).toBe("test-key");
    expect(requests[0]!.searchParams.get("tagged")).toBe("c++");
  });
});

describe("stopReason", () => {
  const reply = (id: number, name: string) =>
    Response.json({ error_id: id, error_name: name, error_message: "理由" }, { status: 400 });

  it("一時的な失敗は取り直し、ほかの400は理由を返す", async () => {
    expect(await stopReason(reply(500, "internal_error"))).toBeUndefined();
    expect(await stopReason(reply(503, "temporarily_unavailable"))).toBeUndefined();
    expect(await stopReason(reply(400, "bad_parameter"))).toContain("理由");
    expect(await stopReason(new Response("", { status: 502 }))).toBeUndefined();
  });
});

describe("fetchCommand", () => {
  it("タグがあれば、--targetを付けたコマンドを返す", () => {
    const command = "node src/infra/stack-overflow/fetch.ts --month 2026-11";
    expect(fetchCommand(month, tagged("hono"))).toBe(`${command} --target {対象のファイル}`);
    expect(fetchCommand(month, null)).toBe(command);
    expect(fetchCommand({ all: true }, null)).toBe(
      "node src/infra/stack-overflow/import.ts --archive {stackoverflow.com.7z} --fetched-at {ダンプの日付}",
    );
  });
});
