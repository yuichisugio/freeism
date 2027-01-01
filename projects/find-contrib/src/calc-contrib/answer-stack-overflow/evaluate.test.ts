/** @see ./evaluate.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { openDatabase, transaction, upsert } from "../../infra/common/database.ts";
import { daysInMonths, type Period } from "../../infra/common/period.ts";
import { target } from "../../infra/common/testing.ts";
import { tagUnits } from "../../infra/stack-overflow/source.ts";
import { saveQuestions } from "../../infra/stack-overflow/store.ts";
import { answer, question } from "../../infra/stack-overflow/testing.ts";
import { pointsCsvs } from "../common/csv.ts";
import { evaluateAnswers } from "./evaluate.ts";

const FETCHED_AT = "2026-12-02T00:00:00.000Z";
const AT = "2026-11-03T01:00:00Z";
const month: Period = { all: false, from: "2026-11", to: "2026-11" };

let directory: string;
let database: string;
let db: DatabaseSync;
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "find-contrib-"));
  database = join(directory, "stack-overflow.db");
  db = openDatabase(database, new URL("../../infra/stack-overflow/schema.sql", import.meta.url));
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  db.close();
  rmSync(directory, { recursive: true });
  vi.restoreAllMocks();
});

// --------------------------------------------------
// データと実行
// --------------------------------------------------

/** 読み終えた単位を記録する。 */
function finish(kind: "day" | "tag", names: string[]): void {
  transaction(db, () => {
    for (const name of names) {
      upsert(db, "units", { kind, name, status: "done", fetched_at: FETCHED_AT });
    }
  });
}
const finishDays = () => finish("day", daysInMonths("2026-11", "2026-11"));

/** 質問1件と、その回答を保存する。 */
const add = (id: number, ...changes: Parameters<typeof question>[2][]) =>
  saveQuestions(db, [question(id, "2026-11-01T00:00:00Z", ...changes)], FETCHED_AT);

/** 評価し、貢献を配列にして返す。 */
function evaluate(changes: Partial<Parameters<typeof evaluateAnswers>[0]> = {}) {
  const { contributions, label } = evaluateAnswers({
    database,
    period: month,
    target: null,
    ...changes,
  });
  return { contributions: [...contributions], label };
}

const hono = target({ stackOverflowTags: ["Hono"] });

describe("Stack Overflowの回答の評価", () => {
  it("採用された回答を50点、5票を25点、マイナスを0点とする", () => {
    finishDays();
    add(10, {
      answers: [
        answer(11, AT, { is_accepted: true, score: 0 }),
        answer(12, AT, { score: 5, owner: { user_id: 8, display_name: "erin" } }),
        answer(13, AT, { score: -3, owner: { user_id: 9, display_name: "" } }),
      ],
    });

    const { contributions, label } = evaluate();
    expect(label).toBe("2026-11");
    expect(contributions[0]).toEqual({
      kind: "answer",
      service: "stack-overflow",
      target: null,
      user: "dave",
      userId: "7",
      userUrl: "https://stackoverflow.com/users/7",
      github: null,
      url: "https://stackoverflow.com/a/11",
      date: AT,
      count: 0,
      max: 50,
      degree: 1,
      points: 50,
      accepted: true,
    });
    expect(contributions.slice(1)).toMatchObject([
      { user: "erin", count: 5, degree: 0.5, points: 25, accepted: false },
      { user: "", userId: "9", count: 0, points: 0 },
    ]);
  });

  it("自分の質問への回答、退会した人の回答、期間の外の回答は数えない", () => {
    finishDays();
    add(10, {
      owner: { user_id: 7 },
      answers: [
        answer(11, AT),
        answer(12, AT, { owner: { display_name: "退会した人" } }),
        answer(13, "2026-12-01T00:00:00Z", { owner: { user_id: 8 } }),
        answer(14, "2026-10-31T23:59:59Z", { owner: { user_id: 8 } }),
      ],
    });
    add(20, { owner: undefined, answers: [answer(21, AT)] });
    expect(evaluate().contributions.map(({ url }) => url)).toEqual([
      "https://stackoverflow.com/a/21",
    ]);
  });

  it("対象があれば、そのタグの質問への回答だけを数え、1件もないタグを表示する", () => {
    finish("tag", tagUnits(["hono", "honox"], 2026));
    add(10, { answers: [answer(11, AT)] });
    add(20, { tags: ["bun"], answers: [answer(21, AT)] });

    const honos = target({ stackOverflowTags: ["Hono", "HonoX"] });
    const { contributions, label } = evaluate({ period: { all: true }, target: honos });
    expect(contributions).toMatchObject([
      { url: "https://stackoverflow.com/a/11", target: "hono" },
    ]);
    expect(label).toBe("全期間（〜2026-11）");
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "stackOverflowTagsに、質問が1件もない名前があります: honox",
    );
  });

  it("タグだけを取得した月は、対象がなければ足りない月とみなす", () => {
    finish("tag", tagUnits(["hono"], 2026));
    expect(() => evaluate()).toThrow(
      "データが足りない月があります: 2026-11\n先に取得してください: node src/infra/stack-overflow/fetch.ts --month 2026-11",
    );
  });

  it("最初の月からすべてそろっていれば、対象がなくても全期間を評価できる", () => {
    add(10, { answers: [answer(11, AT)] });
    expect(() => evaluate({ period: { all: true } })).toThrow(
      "全期間のデータがありません。\n先に取得してください: node src/infra/stack-overflow/import.ts",
    );
    finish("day", daysInMonths("2008-07", "2026-11"));
    const { contributions, label } = evaluate({ period: { all: true } });
    expect(contributions).toHaveLength(1);
    expect(label).toBe("全期間（〜2026-11）");
  });

  it("すべてを取得した月は、タグを取得していなくても、対象を評価できる", () => {
    finishDays();
    add(10, { answers: [answer(11, AT)] });
    expect(evaluate({ target: hono }).contributions).toHaveLength(1);
  });

  it("タグが空なら、データベースがなくても、その旨を表示して0件にする", () => {
    const result = evaluate({ database: join(directory, "none.db"), target: target() });
    expect(result).toEqual({ contributions: [], label: "2026-11" });
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "対象のファイルのstackOverflowTagsが空のため、0件になります。",
    );
  });

  it("順位とPointsのCSVのために、何度でも最初から読める", () => {
    finishDays();
    add(10, { answers: [answer(11, AT)] });
    const { contributions } = evaluateAnswers({ database, period: month, target: null });
    expect(Array.isArray(contributions)).toBe(false);
    expect([...contributions]).toHaveLength(1);
    expect([...contributions]).toHaveLength(1);
  });

  it("PointsのCSVに、Stack OverflowのユーザーIDで登録できる", () => {
    finishDays();
    add(10, { answers: [answer(11, AT, { is_accepted: true })] });
    const [csv] = pointsCsvs(evaluate().contributions, { folder: "answer-stack-overflow" });
    expect(csv).toContain('"","","","stackoverflow","","7","",50,"2026-11"');
  });
});
