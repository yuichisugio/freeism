/** @see ./evaluate.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { StoreItem } from "../../infra/chrome-web-store/api.ts";
import { saveItem } from "../../infra/chrome-web-store/store.ts";
import { openDatabase, upsert } from "../../infra/common/database.ts";
import type { Period } from "../../infra/common/period.ts";
import type { Target } from "../../infra/common/target.ts";
import { finishRound, startRound } from "../../infra/common/units.ts";
import { combinedPerson } from "../combine/combine.ts";
import { rank } from "../common/ranking.ts";
import { contribution } from "../common/testing.ts";
import { evaluateExtensions } from "./evaluate.ts";

const FETCHED_AT = "2026-12-02T00:00:00.000Z";
const month = (from: string, to = from): Period => ({ all: false, from, to });

let directory: string;
let database: string;
let store: DatabaseSync;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "find-contrib-"));
  database = join(directory, "chrome-web-store.db");
  const schema = new URL("../../infra/chrome-web-store/schema.sql", import.meta.url);
  store = openDatabase(database, schema);
});
afterEach(() => {
  store.close();
  rmSync(directory, { recursive: true });
  vi.restoreAllMocks();
});

// --------------------------------------------------
// データと実行
// --------------------------------------------------

/** 2026年11月に公開された拡張機能を1件保存し、読み終えたことを記録する。 */
function add(id: string, changes: Partial<StoreItem> = {}): void {
  const item: StoreItem = {
    id,
    type: "extension",
    name: `拡張${id}`,
    category: null,
    users: 1000,
    ratingAverage: null,
    ratingCount: null,
    publishedAt: "2026-11-03T01:23:45Z",
    updatedAt: "2026-11-03T01:23:45Z",
    publisherId: "u1",
    publisherName: "frank",
    officialSite: null,
    ...changes,
  };
  saveItem(store, item, FETCHED_AT);
  upsert(store, "units", { kind: "item", name: id, status: "done", fetched_at: FETCHED_AT });
}

/** 全体の取得を、2026年12月に最後まで終えたことにする。 */
function finishAll(): void {
  finishRound(store, startRound(store, new Date("2026-12-01T00:00:00Z")), new Date(FETCHED_AT));
}

/** 拡張機能を指定する対象を作る。 */
const target = (...chromeExtensions: string[]): Target => ({
  name: "hono",
  repositories: [],
  keywords: [],
  zennTopics: [],
  qiitaTags: [],
  devToTags: [],
  stackOverflowTags: [],
  openCollective: [],
  translations: [],
  packages: [],
  chromeExtensions,
});

/** 作ったデータベースを評価する。 */
const evaluate = (period: Period = month("2026-11"), of: Target | null = null) =>
  evaluateExtensions({ database, period, target: of });
/** 評価した拡張機能の名前を返す。 */
const names = (period?: Period, of?: Target) =>
  evaluate(period, of).contributions.map(({ name }) => name);

// --------------------------------------------------
// テスト
// --------------------------------------------------

describe("evaluateExtensions", () => {
  it("利用者数と星の平均から点を付け、計算に使った値を残す", () => {
    add("a", { users: 9000, ratingAverage: 4, ratingCount: 10 });
    finishAll();
    expect(evaluate()).toEqual({
      contributions: [
        {
          kind: "extension",
          service: "chrome-web-store",
          target: null,
          user: "frank",
          userId: "u1",
          userUrl: "https://chromewebstore.google.com/detail/a",
          github: null,
          url: "https://chromewebstore.google.com/detail/a",
          date: "2026-11-03T01:23:45Z",
          count: 9000,
          max: 100,
          degree: expect.closeTo(0.72),
          points: expect.closeTo(72),
          name: "拡張a",
          ratingAverage: 4,
          ratingCount: 10,
        },
      ],
      label: "2026-11",
    });
  });

  it("評価がなければ星4とみなし、1件の星5では大きく変えず、利用者がいなければ0点にする", () => {
    add("a", { users: 1000 });
    add("b", { users: 1000, ratingAverage: 5, ratingCount: 1 });
    add("c", { users: null, ratingAverage: 5, ratingCount: 100 });
    finishAll();
    const points = evaluate().contributions.map((extension) => extension.points);
    expect(points).toEqual([expect.closeTo(40), expect.closeTo(40.909, 3), 0]);
  });

  it("期間に公開された拡張機能だけを数え、テーマと旧Chromeアプリは数えない", () => {
    add("a", { publishedAt: "2026-10-31T23:59:59Z" });
    add("b", { publishedAt: "2026-11-01T00:00:00Z" });
    add("c", { publishedAt: "2026-11-30T23:59:59Z" });
    add("d", { publishedAt: "2026-12-01T00:00:00Z" });
    add("e", { type: "theme" });
    add("f", { type: "packaged_app" });
    finishAll();
    expect(names()).toEqual(["拡張b", "拡張c"]);
    expect(names({ all: true })).toEqual(["拡張a", "拡張b", "拡張c"]);
    expect(evaluate({ all: true }).label).toBe("全期間（〜2026-11）");
  });

  it("作者をIDで分け、期間の外も含めて最初に公開した拡張機能を、作者のURLにする", () => {
    add("a", { publishedAt: "2020-01-01T00:00:00Z", type: "theme" });
    add("b", { publishedAt: "2021-01-01T00:00:00Z" });
    add("c");
    add("d", { publisherId: "u2", publisherName: "" });
    finishAll();
    const people = evaluate().contributions.map(({ user, userId, userUrl }) => [
      user,
      userId,
      userUrl.at(-1),
    ]);
    expect(people).toEqual([
      ["frank", "u1", "b"],
      ["", "u2", "d"],
    ]);
  });

  it("表示名が同じ別の作者に、もう一方の拡張機能のURLを付けない", () => {
    add("a", { publishedAt: "2020-01-01T00:00:00Z" });
    add("b", { publisherId: "u2" });
    finishAll();
    const [extension] = evaluate().contributions;
    expect(extension).toMatchObject({
      user: "frank",
      userId: "u2",
      userUrl: "https://chromewebstore.google.com/detail/b",
    });
  });

  it("全体の取得が終わっていなければ、足りない月と取得のコマンドを表示する", () => {
    add("a");
    expect(() => evaluate()).toThrow(
      "データが足りない月があります: 2026-11\n先に取得してください: node src/infra/chrome-web-store/fetch.ts --all",
    );
    finishAll();
    expect(() => evaluate(month("2026-11", "2026-12"))).toThrow("2026-12");
  });

  it("ほかのサービスの貢献と合算できる", () => {
    add("a", { users: 9000, ratingAverage: 4, ratingCount: 10 });
    add("b", { publisherId: "u2", publisherName: "frank" });
    finishAll();
    const people = rank([...evaluate().contributions, contribution()], combinedPerson);
    expect(people.map(({ name, points }) => [name, points])).toEqual([
      ["frank", 72],
      ["alice", 50],
      ["frank", 40],
    ]);
  });

  describe("targetがあるとき", () => {
    it("全体の取得が終わっていなくても、指定した拡張機能だけを数える", () => {
      add("a");
      add("b");
      const { contributions } = evaluate(month("2026-11"), target("a"));
      expect(contributions.map((extension) => [extension.name, extension.target])).toEqual([
        ["拡張a", "hono"],
      ]);
    });

    it("読んでいない拡張機能があれば、対象のファイルを付けた取得のコマンドを表示する", () => {
      add("a");
      expect(() => evaluate(month("2026-11"), target("a", "b"))).toThrow(
        "fetch.ts --all --target {対象のファイル}",
      );
    });

    it("公開中の拡張機能ではないIDを表示して、続ける", () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      add("a");
      add("b", { type: "theme" });
      expect(names(month("2026-11"), target("a", "b"))).toEqual(["拡張a"]);
      expect(log).toHaveBeenCalledWith(
        "chromeExtensionsに、公開中の拡張機能ではないIDがあります: b",
      );
    });

    it("IDが空なら、データベースがなくても、その旨を表示して0件にする", () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const options = { database: join(directory, "none.db"), target: target() };
      expect(evaluateExtensions({ ...options, period: month("2026-11") })).toEqual({
        contributions: [],
        label: "2026-11",
      });
      expect(log.mock.calls.flat().join("\n")).toContain("chromeExtensionsが空");
      expect(evaluateExtensions({ ...options, period: { all: true } }).label).toBe("全期間");
    });
  });
});
