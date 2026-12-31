/** @see ./import-csv.ts */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { openDatabase } from "../common/database.ts";
import { finishRound, roundCoverage, startRound } from "../common/units.ts";
import { crawlChromeWebStore } from "./crawl.ts";
import { importItems } from "./import-csv.ts";
import { fakeStore, storeId } from "./testing.ts";

const [a, b, c, d] = ["a", "b", "c", "d"].map(storeId) as [string, string, string, string];
const FETCHED_AT = "2026-12-30T13:59:00Z";

let folder: string;
let db: ReturnType<typeof openDatabase>;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "chrome-import-"));
  db = openDatabase(":memory:", new URL("./schema.sql", import.meta.url));
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  rmSync(folder, { recursive: true });
  vi.restoreAllMocks();
});

/** 資料のitems_basic.csvの列と、見本の値。 */
const BASIC = {
  item_id: a,
  type: "extension",
  name: "名前",
  category: "productivity/tools",
  users: "9000",
  rating_average: "4.5",
  rating_count: "12",
  version: "1.0",
  first_published_at: "2026-11-03T01:23:45Z",
  updated_at: "2026-12-01T00:00:00Z",
  publisher_id: "u1",
  publisher_name: "作者",
  manifest_version: "3",
};

/** 行をCSVに書き、パスを返す。 */
function write(name: string, rows: Record<string, string>[]) {
  const path = join(folder, name);
  const lines = [Object.keys(rows[0]!), ...rows.map((row) => Object.values(row))];
  writeFileSync(path, `\uFEFF${lines.map((line) => `${line.join(",")}\r\n`).join("")}`);
  return path;
}

/** 公開中の行と、中身がなかったIDを取り込む。 */
const run = (
  items: Record<string, string>[],
  { gone = [d], fetchedAt = FETCHED_AT }: { gone?: string[]; fetchedAt?: string } = {},
) =>
  importItems({
    db,
    items: write("items.csv", items),
    unavailable: write(
      "unavailable.csv",
      gone.map((id) => ({ item_id: id, url: "", status: "unavailable", fetched_at: "" })),
    ),
    fetchedAt: new Date(fetchedAt),
  });

/** 偽のストアから続きを集め、読んだIDを返す。 */
async function crawl(ids: string[], now: string) {
  const store = fakeStore({ items: ids.map((id) => ({ id, users: 1 })), deleted: [d] });
  await crawlChromeWebStore({
    db,
    client: createClient({ requestsPerSecond: 1e6, fetch: store.fetch }),
    now: () => new Date(now),
  });
  return store.requests
    .filter((url) => url.includes("/detail/"))
    .map((url) => new URL(url).pathname.split("/").at(-1));
}

const rows = () => db.prepare("SELECT id, users FROM items ORDER BY id").all();

describe("importItems", () => {
  it("行の値を、取得したときと同じ形で保存する", async () => {
    await run([BASIC]);
    expect(db.prepare("SELECT * FROM items").all()).toEqual([
      {
        id: a,
        type: "extension",
        name: "名前",
        category: "productivity/tools",
        users: 9000,
        rating_average: 4.5,
        rating_count: 12,
        published_at: "2026-11-03T01:23:45Z",
        updated_at: "2026-12-01T00:00:00Z",
        publisher_id: "u1",
        publisher_name: "作者",
        official_site: null,
        fetched_at: new Date(FETCHED_AT).toISOString(),
      },
    ]);
  });

  it("空欄の数はnullにし、公開日の空欄には最終更新日を使う", async () => {
    const empty = { category: "", users: "", rating_average: "", rating_count: "" };
    await run([{ ...BASIC, ...empty, first_published_at: "", official_site: "example.com" }]);
    expect(db.prepare("SELECT * FROM items").get()).toMatchObject({
      category: null,
      users: null,
      rating_average: null,
      rating_count: null,
      published_at: "2026-12-01T00:00:00Z",
      official_site: "example.com",
    });
  });

  it("メールアドレスの表示名を保存しない", async () => {
    await run([{ ...BASIC, publisher_name: "alice@example.com" }]);
    expect(db.prepare("SELECT publisher_id, publisher_name FROM items").all()).toEqual([
      { publisher_id: "u1", publisher_name: "" },
    ]);
  });

  it("1つのトランザクションに収まらない数の行も、すべて保存する", async () => {
    const items = Array.from({ length: 1001 }, (_, index) => ({
      ...BASIC,
      item_id: String(index),
    }));
    await run(items);
    expect(rows()).toHaveLength(1001);
    expect(log.mock.calls.flat().join("\n")).toContain("公開中1001件、中身なし1件");
  });

  it("続きの取得は、増えたアイテムだけを読んで回を終える", async () => {
    await run([BASIC, { ...BASIC, item_id: b }]);
    expect(roundCoverage(db).all).toBeUndefined();
    expect(await crawl([a, b, c], "2027-01-05T00:00:00Z")).toEqual([c]);
    expect(roundCoverage(db).all).toEqual({ from: "", to: "2026-11" });
  });

  it("その回で読んだものは、上書きしない", async () => {
    startRound(db, new Date("2026-12-30T00:00:00Z"));
    await crawl([a], "2026-12-31T00:00:00Z");
    await run([BASIC, { ...BASIC, item_id: b }]);
    expect(rows()).toEqual([
      { id: a, users: 1 },
      { id: b, users: 9000 },
    ]);
  });

  it("前の月の回が終わっていれば、新しい回として取り込む", async () => {
    const round = startRound(db, new Date("2026-11-10T00:00:00Z"));
    finishRound(db, round, new Date("2026-11-11T00:00:00Z"));
    await run([BASIC]);
    expect(startRound(db, new Date("2026-12-31T00:00:00Z")).startedAt).toBe(
      new Date(FETCHED_AT).toISOString(),
    );
  });

  it("前の回で読んだアイテムが、CSVで中身なしになっていれば消す", async () => {
    await crawl([a, b], "2026-11-10T00:00:00Z");
    await run([BASIC], { gone: [b] });
    expect(rows()).toEqual([{ id: a, users: 9000 }]);
  });

  it("CSVより後に始めた取得があれば、続け方を示してエラーにする", async () => {
    startRound(db, new Date("2026-12-31T00:00:00Z"));
    const importing = run([BASIC]);
    await expect(importing).rejects.toThrow(CommandError);
    await expect(importing).rejects.toThrow(/fetch\.ts.*chrome-web-store\.db/s);
    expect(rows()).toEqual([]);
  });
});
