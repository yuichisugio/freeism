/** @see ./import-dump.ts */
import type { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { openDatabase } from "../common/database.ts";
import { target } from "../common/testing.ts";
import { crawlStackOverflow } from "./crawl.ts";
import { importDump, splitLines } from "./import-dump.ts";
import { coverage } from "./source.ts";
import { answer, fakeStackOverflow, question } from "./testing.ts";

const DUMPED_AT = new Date("2026-10-06T00:00:00Z");

let db: DatabaseSync;
beforeEach(() => {
  db = openDatabase(":memory:", new URL("./schema.sql", import.meta.url));
  vi.spyOn(console, "log").mockImplementation(() => {});
});

// --------------------------------------------------
// 偽のダンプ
// --------------------------------------------------

/**
 * ダンプの1行を作る。
 * 本物の行は、CRLFで終わる。
 */
const row = (attributes: Record<string, string | number>) =>
  `  <row ${Object.entries(attributes)
    .map(([name, value]) => `${name}="${value}"`)
    .join(" ")} />\r`;

const post = (id: number, type: number, createdAt: string, rest: Record<string, string | number>) =>
  row({
    Id: id,
    PostTypeId: type,
    CreationDate: `${createdAt}.667`,
    Score: 0,
    Body: "&lt;p&gt; Id= OwnerUserId= 捨てる本文&lt;/p&gt;",
    ...rest,
  });
const questionRow = (id: number, createdAt: string, rest: Record<string, string | number> = {}) =>
  post(id, 1, createdAt, { OwnerUserId: 1, Tags: "&lt;hono&gt;", AnswerCount: 1, ...rest });
const answerRow = (
  id: number,
  parent: number,
  createdAt: string,
  rest: Record<string, string | number> = {},
) => post(id, 2, createdAt, { ParentId: parent, OwnerUserId: 7, ...rest });

/** ダンプを取り込む。 */
async function load(posts: Iterable<string>, users: string[] = [], dumpedAt = DUMPED_AT) {
  const files: Record<string, Iterable<string>> = { "Posts.xml": posts, "Users.xml": users };
  await importDump({
    db,
    fetchedAt: dumpedAt,
    // eslint-disable-next-line @typescript-eslint/require-await
    readLines: async function* (name) {
      yield* ['\ufeff<?xml version="1.0" encoding="utf-8"?>\r', "<!--\r", "  -->\r", "<posts>\r"];
      yield* files[name]!;
      yield "</posts>";
    },
  });
}

const rows = (table: string) =>
  db
    .prepare(`SELECT * FROM ${table}`)
    .all()
    .map((found) => ({ ...found }));

// --------------------------------------------------
// 取り込み
// --------------------------------------------------

describe("importDump", () => {
  it("回答の付いた質問と、そのタグと回答を、取得したときと同じ形で保存する", async () => {
    await load(
      [
        questionRow(4, "2008-07-31T21:42:52", {
          AcceptedAnswerId: 7,
          Tags: "&lt;C#&gt;&lt;floating-point&gt;",
          AnswerCount: 2,
        }),
        questionRow(5, "2008-07-31T22:00:00", { AnswerCount: 0 }),
        // タグの説明など、質問と回答のほかの投稿。
        post(6, 5, "2008-07-31T22:05:00", {}),
        answerRow(7, 4, "2008-07-31T22:17:57", { Score: 522 }),
        answerRow(8, 4, "2008-08-01T00:00:00", { Score: -3, OwnerUserId: 9 }),
      ],
      [
        row({ Id: 7, DisplayName: "Dave &amp; &#39;D&#39; &lt;3" }),
        row({ Id: 9, DisplayName: "someone@example.com" }),
      ],
    );

    expect(rows("questions")).toEqual([{ id: 4, owner_id: 1, created_at: "2008-07-31T21:42:52Z" }]);
    expect(rows("question_tags")).toEqual([
      { question_id: 4, tag: "c#" },
      { question_id: 4, tag: "floating-point" },
    ]);
    const common = { question_id: 4, fetched_at: DUMPED_AT.toISOString() };
    expect(rows("answers")).toEqual([
      {
        ...common,
        id: 7,
        user_id: 7,
        user_name: "Dave & 'D' <3",
        score: 522,
        accepted: 1,
        created_at: "2008-07-31T22:17:57Z",
      },
      {
        ...common,
        id: 8,
        user_id: 9,
        user_name: "",
        score: -3,
        accepted: 0,
        created_at: "2008-08-01T00:00:00Z",
      },
    ]);
  });

  it("退会した人は、IDを空にし、残っている名前を使う", async () => {
    const left = post(8, 2, "2008-08-01T00:00:00", { ParentId: 4, OwnerDisplayName: "user3" });
    await load([questionRow(4, "2008-07-31T21:42:52"), left]);
    expect(rows("answers")).toMatchObject([{ user_id: null, user_name: "user3" }]);
  });

  it("最後の投稿の前の日までを終わったものとし、残りの日だけを取得で読む", async () => {
    await load([
      questionRow(1, "2026-08-31T00:00:00"),
      answerRow(2, 1, "2026-09-30T12:00:00", { Score: 1 }),
    ]);
    const missing = () => coverage(db).missing("2008-07", "2026-10");
    expect(missing()).toEqual(["2026-09", "2026-10"]);

    const { fetch, requests } = fakeStackOverflow({
      questions: [
        question(1, "2026-08-31T00:00:00Z", {
          answers: [answer(2, "2026-09-30T12:00:00Z"), answer(3, "2026-09-30T20:00:00Z")],
        }),
      ],
    });
    await crawlStackOverflow({
      db,
      client: createClient({ requestsPerSecond: 1e6, fetch }),
      scope: { from: "2026-08", to: "2026-09" },
      key: undefined,
      now: () => new Date("2026-10-20T00:00:00Z"),
    });
    expect(requests).toHaveLength(2);
    expect(missing()).toEqual(["2026-10"]);
    expect(rows("answers").map(({ id }) => id)).toEqual([2, 3]);
  });

  it("タグを指定した全期間の評価に、そのまま使える", async () => {
    await load([questionRow(1, "2026-08-31T00:00:00"), answerRow(2, 1, "2026-09-30T12:00:00")]);
    const { all } = coverage(db, target({ stackOverflowTags: ["hono"] }));
    expect(all).toEqual({ from: "2008-07", to: "2026-08" });
  });

  it("ダンプより後に読んだ回答と日は、そのままにする", async () => {
    const { fetch } = fakeStackOverflow({
      questions: [
        question(1, "2026-08-01T00:00:00Z", {
          answers: [answer(2, "2026-08-02T00:00:00Z", { score: 50 })],
        }),
      ],
    });
    await crawlStackOverflow({
      db,
      client: createClient({ requestsPerSecond: 1e6, fetch }),
      scope: { from: "2026-08", to: "2026-08" },
      key: undefined,
      now: () => new Date("2026-12-31T00:00:00Z"),
    });
    await load([
      questionRow(1, "2026-08-01T00:00:00"),
      answerRow(2, 1, "2026-08-02T00:00:00", { Score: 1 }),
      answerRow(3, 1, "2026-09-30T12:00:00", { Score: 1 }),
    ]);
    expect(rows("answers")).toMatchObject([
      { id: 2, score: 50, fetched_at: "2026-12-31T00:00:00.000Z" },
      { id: 3, score: 1, fetched_at: DUMPED_AT.toISOString() },
    ]);
    const days = db.prepare("SELECT DISTINCT fetched_at FROM units WHERE name LIKE '2026-08-%'");
    expect(days.all()).toMatchObject([{ fetched_at: "2026-12-31T00:00:00.000Z" }]);
  });

  it("新しいダンプを取り込むと、前のダンプの回答の数を上書きする", async () => {
    const posts = (score: number) => [
      questionRow(1, "2026-08-01T00:00:00", score > 1 ? { AcceptedAnswerId: 2 } : {}),
      answerRow(2, 1, "2026-08-02T00:00:00", { Score: score }),
    ];
    await load(posts(1));
    await load(posts(5), [], new Date("2027-01-06T00:00:00Z"));
    expect(rows("answers")).toMatchObject([{ id: 2, score: 5, accepted: 1 }]);
  });

  it("途中で止めても、前の内容を変えない", async () => {
    const posts = [
      questionRow(1, "2026-08-01T00:00:00", { AcceptedAnswerId: 2 }),
      answerRow(2, 1, "2026-08-02T00:00:00"),
    ];
    await load(posts);
    const before = ["questions", "answers", "units"].map(rows);
    const stopped = function* () {
      // 1つのトランザクションで保存する行の数だけ読んだあとに止める。
      yield answerRow(2, 1, "2026-08-02T00:00:00", { Score: 9 });
      for (let id = 3; id <= 10_001; id++) yield answerRow(id, 1, "2026-08-03T00:00:00");
      throw new Error("止める");
    };
    await expect(load(stopped(), [], new Date("2027-01-06T00:00:00Z"))).rejects.toThrow("止める");
    expect(["questions", "answers", "units"].map(rows)).toEqual(before);
  });

  it("投稿が番号の順に並んでいなくても、同じ内容になり、いちばん新しい回答の前の日までを終わったものとする", async () => {
    await load([
      answerRow(3, 1, "2026-09-30T12:00:00"),
      answerRow(2, 1, "2026-09-01T00:00:00", { Score: 4 }),
      questionRow(1, "2026-08-31T00:00:00", { AcceptedAnswerId: 2 }),
    ]);
    expect(rows("answers")).toMatchObject([
      { id: 2, score: 4, accepted: 1 },
      { id: 3, score: 0, accepted: 0 },
    ]);
    expect(rows("questions")).toHaveLength(1);
    expect(coverage(db).missing("2008-07", "2026-10")).toEqual(["2026-09", "2026-10"]);
  });

  it("回答が1件もなければ、エラーにする", async () => {
    await expect(load([])).rejects.toThrow(/Posts\.xml/);
  });
});

describe("splitLines", () => {
  it("かたまりの切れ目によらず、改行だけで分ける", async () => {
    // eslint-disable-next-line @typescript-eslint/require-await
    async function* chunks() {
      yield "a\u2028b\nc";
      yield "";
      yield "d\r e\n";
      yield "f";
    }
    const lines: string[] = [];
    for await (const line of splitLines(chunks())) lines.push(line);
    expect(lines).toEqual(["a\u2028b", "cd\r e", "f"]);
  });
});
