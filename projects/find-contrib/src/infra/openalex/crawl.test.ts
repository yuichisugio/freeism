/** @see ./crawl.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { stopAfter } from "../common/testing.ts";
import { crawlWorks } from "./crawl.ts";
import { openSnapshot } from "./source.ts";
import { fakeSnapshot } from "./testing.ts";

let directory: string;
let database: string;
beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  directory = mkdtempSync(join(tmpdir(), "find-contrib-openalex-"));
  database = join(directory, "openalex.db");
});
afterEach(() => {
  rmSync(directory, { recursive: true });
  vi.restoreAllMocks();
});

const names = ["d=1/a", "d=1/b", "d=2/a", "d=2/b"];
const yearsIn = (partial = false) =>
  [...openSnapshot(database, partial).works()].map(({ years }) => [...years]);
const YEARS = [2010, 2015, 2018, 2020];

describe("crawlWorks", () => {
  it("すべてのファイルを読み、評価から同じ中身を読める", async () => {
    await crawlWorks({ database, client: fakeSnapshot(names).client });

    expect(yearsIn()).toEqual([YEARS, YEARS, YEARS, YEARS]);
    expect(openSnapshot(database, false)).toMatchObject({
      date: "2026-10-14",
      files: 4,
      maxId: 7_000_000_001,
    });
  });

  it("途中で止めても、続きから読む", async () => {
    const { client } = fakeSnapshot(names);
    await expect(crawlWorks({ database, client: stopAfter(client, 60) })).rejects.toThrow("中断");
    const { client: second, requests } = fakeSnapshot(names);
    await crawlWorks({ database, client: second });

    expect(new Set(requests).size).toBeLessThan(names.length);
    expect(yearsIn()).toHaveLength(4);
  });

  it("countを指定すると、等間隔に選んだ分だけを読み、評価にはpartialが要る", async () => {
    const { client, requests } = fakeSnapshot(names);
    await crawlWorks({ database, client, count: 2 });

    expect([...new Set(requests)].map((url) => url.slice(-13))).toEqual([
      "d=1/a.parquet",
      "d=2/a.parquet",
    ]);
    expect(() => openSnapshot(database, false)).toThrow("取得が終わっていません（2/4ファイル）");
    expect(yearsIn(true)).toHaveLength(2);
  });

  it("スナップショットが新しくなったら、初めから読み直す", async () => {
    await crawlWorks({ database, client: fakeSnapshot(names).client });
    await crawlWorks({ database, client: fakeSnapshot(["d=3/a"], "2027-01-13").client });

    expect(openSnapshot(database, false)).toMatchObject({ date: "2027-01-13", files: 1 });
    expect(yearsIn()).toEqual([YEARS]);
  });
});
