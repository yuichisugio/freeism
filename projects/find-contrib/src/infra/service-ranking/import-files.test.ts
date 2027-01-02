/** @see ./import-files.ts */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { openDatabase } from "../common/database.ts";
import { importRanking } from "./import-files.ts";
import { readDomains } from "./source.ts";

const directory = mkdtempSync(join(tmpdir(), "find-contrib-ranking-"));
afterAll(() => rmSync(directory, { recursive: true }));

/** 小さなファイルで試すための、Radarの区切り。 */
const BUCKETS = [2, 4, 5];

/** 元データのフォルダを作る。radarは区切りごとのホスト、cruxはオリジンと区切り。 */
function writeInput(
  name: string,
  { radar, crux }: { radar: Partial<Record<number, string[]>>; crux: [string, number][] },
) {
  const input = join(directory, name);
  mkdirSync(join(input, "radar"), { recursive: true });
  let hosts: string[] = [];
  for (const bucket of BUCKETS) {
    // 大きい区切りは、小さい区切りのホストを含む。
    hosts = [...hosts, ...(radar[bucket] ?? [])];
    writeFileSync(
      join(input, `radar/ranking_top_${bucket}.csv`),
      `domain\n${hosts.map((host) => `${host}\n`).join("")}`,
    );
  }
  writeFileSync(
    join(input, "crux_202611.csv.gz"),
    gzipSync(`origin,rank\n${crux.map((row) => `${row.join(",")}\n`).join("")}`),
  );
  writeFileSync(join(input, "public_suffix_list.dat"), "com\njp\nco.jp\nne.jp\n");
  writeFileSync(join(input, "domain_owner.json"), JSON.stringify({ "google.com": "Google LLC" }));
  return input;
}

const schema = new URL("./schema.sql", import.meta.url);

/** 取り込んで、保存したドメインを名前の順に返す。 */
async function importAndRead(name: string, inputs: string[]) {
  const database = join(directory, `${name}.db`);
  for (const input of inputs) {
    const db = openDatabase(database, schema);
    await importRanking({ db, input, month: "2026-11", radarBuckets: BUCKETS });
    db.close();
  }
  return readDomains(database, "2026-11");
}

const first = writeInput("first", {
  radar: {
    2: ["google.com", "ne.jp"],
    4: ["www.google.com", "API.Example.co.jp"],
    5: ["example.co.jp"],
  },
  crux: [
    ["https://shop.example.co.jp", 5000],
    ["https://www.example.co.jp:8443", 1000],
    ["http://alice.ne.jp", 10000],
  ],
});

describe("importRanking", () => {
  it("ドメインごとにまとめ、いちばんよい区切りを残す", async () => {
    expect(await importAndRead("first", [first])).toEqual([
      { domain: "alice.ne.jp", radar: null, crux: 10000, isSuffix: false, owner: null },
      { domain: "example.co.jp", radar: 4, crux: 1000, isSuffix: false, owner: null },
      { domain: "google.com", radar: 2, crux: null, isSuffix: false, owner: "Google LLC" },
      { domain: "ne.jp", radar: 2, crux: null, isSuffix: true, owner: null },
    ]);
  });

  it("同じ月をもう一度取り込むと、前のドメインを残さない", async () => {
    const second = writeInput("second", {
      radar: { 2: ["new.com", "www.new.com"], 4: ["a.new.com", "b.new.com"], 5: ["c.new.com"] },
      crux: [],
    });
    const domains = await importAndRead("twice", [first, second]);
    expect(domains.map(({ domain }) => domain)).toEqual(["new.com"]);
  });

  it("元データのファイルがなければ、そのパスを示す", async () => {
    await expect(importAndRead("none", [join(directory, "nowhere")])).rejects.toThrow(
      /元データがありません.*nowhere/,
    );
  });

  it("Radarのファイルの件数が区切りに足りなければ、保存せずに止まる", async () => {
    const short = writeInput("short", {
      radar: { 2: ["a.com", "b.com"], 4: ["c.com"], 5: ["d.com", "e.com"] },
      crux: [],
    });
    await expect(importAndRead("short", [short])).rejects.toThrow(/ranking_top_4\.csv.*3件/);
  });

  it("CrUXの区切りを数として読めなければ、保存せずに止まる", async () => {
    const broken = writeInput("broken", {
      radar: { 2: ["a.com", "b.com"], 4: ["c.com", "d.com"], 5: ["e.com"] },
      crux: [["https://a.com", Number.NaN]],
    });
    await expect(importAndRead("broken", [broken])).rejects.toThrow(/https:\/\/a\.com/);
  });
});

describe("readDomains", () => {
  it("取り込んでいない月なら、取り込みのコマンドを示す", async () => {
    await importAndRead("month", [first]);
    expect(() => readDomains(join(directory, "month.db"), "2026-10")).toThrow(
      /2026-10[^]*node src\/infra\/service-ranking\/import\.ts --month 2026-10/,
    );
  });
});
