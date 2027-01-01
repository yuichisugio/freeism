/** @see ./evaluate.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { openDatabase, upsert } from "../../infra/common/database.ts";
import type { Period } from "../../infra/common/period.ts";
import type { Target } from "../../infra/common/target.ts";
import type { QiitaItem } from "../../infra/qiita/api.ts";
import { dayUnits } from "../../infra/qiita/crawl.ts";
import { saveItems } from "../../infra/qiita/store.ts";
import { item } from "../../infra/qiita/testing.ts";
import { evaluateArticles } from "../common/article-evaluation.ts";
import { qiitaEvaluation } from "./evaluate.ts";

const FETCHED_AT = "2026-12-02T00:00:00.000Z";
const month = (from: string, to = from): Period => ({ all: false, from, to });

let directory: string;
let database: string;
let qiita: DatabaseSync;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "find-contrib-"));
  database = join(directory, "qiita.db");
  qiita = openDatabase(database, new URL("../../infra/qiita/schema.sql", import.meta.url));
  finishMonth("2026-11");
});
afterEach(() => {
  qiita.close();
  rmSync(directory, { recursive: true });
  vi.restoreAllMocks();
});

// --------------------------------------------------
// データと実行
// --------------------------------------------------

/** 月のすべての日を読み終えたことを記録する。 */
function finishMonth(name: string): void {
  for (const day of dayUnits(name)) {
    upsert(qiita, "units", { kind: "day", name: day, status: "done", fetched_at: FETCHED_AT });
  }
}

/** 2026年11月の記事を1件保存する。 */
const addArticle = (id: string, changes: Partial<QiitaItem> = {}) =>
  saveItems(qiita, [item(id, "2026-11-03T10:00:00+09:00", changes)], FETCHED_AT);

/** honoを対象にする指定を作り、changesの項目を置き換える。 */
const target = (changes: Partial<Target>): Target => ({
  name: "hono",
  repositories: [],
  keywords: [],
  zennTopics: [],
  qiitaTags: [],
  devToTags: [],
  stackOverflowTags: [],
  openCollective: [],
  chromeExtensions: [],
  packages: [],
  translations: [],
  ...changes,
});

/** 作ったデータベースを、いいねだけで評価する。 */
const evaluate = (changes: Partial<Parameters<typeof evaluateArticles>[1]> = {}) =>
  evaluateArticles(qiitaEvaluation, {
    database,
    bookmarkDatabase: null,
    period: month("2026-11"),
    target: null,
    ...changes,
  });

describe("Qiitaの記事の評価", () => {
  it("いいね9の記事を75点、反応のない記事を0点とし、執筆者のページとGitHub名を添える", () => {
    const user = { id: "bob", permanent_id: 7, github_login_name: "bob-gh" };
    addArticle("a", { likes_count: 9, user });
    addArticle("b", { user: { ...user, id: "carol", github_login_name: null } });

    expect(evaluate().contributions).toMatchObject([
      {
        service: "qiita",
        user: "bob",
        userId: null,
        userUrl: "https://qiita.com/bob",
        github: "bob-gh",
        url: "https://qiita.com/bob/items/0000000000000000000a",
        date: "2026-11-03T01:00:00Z",
        count: 9,
        points: 75,
      },
      { user: "carol", github: null, count: 0, points: 0 },
    ]);
  });

  it("qiitaTagsのタグが付いた記事を、大文字と小文字を区別せずに数える", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    addArticle("a", { tags: [{ name: "Next.js" }] });
    addArticle("b", { tags: [{ name: "Ruby" }] });

    const { contributions } = evaluate({ target: target({ qiitaTags: ["next.js", "HonoX"] }) });

    expect(contributions.map(({ url }) => url.at(-1))).toEqual(["a"]);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "qiitaTagsに、記事が1件もない名前があります: honox",
    );
  });

  it("途中の月が欠けていれば、その月と、同じ期間の取得のコマンドを表示する", () => {
    finishMonth("2026-09");

    expect(() => evaluate({ period: month("2026-09", "2026-11") })).toThrow(
      "データが足りない月があります: 2026-10\n先に取得してください: node src/infra/qiita/fetch.ts --from 2026-09 --to 2026-11",
    );
  });

  it("1か月だけの取得で全期間を評価すると、足りない月をまとめて表示する", () => {
    expect(() => evaluate({ period: { all: true } })).toThrow(
      "データが足りない月があります: 2011-09〜2026-10\n先に取得してください: node src/infra/qiita/fetch.ts --all",
    );
  });

  it("ブックマークのデータベースがなければ、Qiitaの件数を取得するコマンドを表示する", () => {
    expect(() => evaluate({ bookmarkDatabase: join(directory, "none.db") })).toThrow(
      "先に取得してください: node src/infra/hatena-bookmark/fetch.ts --service qiita --month 2026-11",
    );
  });
});
