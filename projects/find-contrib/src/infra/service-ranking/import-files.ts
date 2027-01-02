/**
 * Cloudflare RadarとCrUXのファイルから、ドメインが入っている区切りを取り込む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「サービスの順位」
 * @see ./import-files.test.ts
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { CommandError } from "../common/command.ts";
import { readCsv } from "../common/csv.ts";
import { transaction } from "../common/database.ts";
import { MISSING_TOLERANCE } from "../common/import.ts";
import { parseSuffixes, registrableDomain } from "./suffixes.ts";

/** Radarのファイルの区切り。大きい区切りは、小さい区切りのドメインを含む。 */
const RADAR_BUCKETS = [
  200, 500, 1_000, 2_000, 5_000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000, 1_000_000,
];

/** 元データのフォルダの中の、ファイルの場所を返す。 */
function inputPaths(input: string, month: string, radarBuckets: number[]) {
  const paths = {
    suffixes: join(input, "public_suffix_list.dat"),
    owners: join(input, "domain_owner.json"),
    crux: join(input, `crux_${month.replace("-", "")}.csv.gz`),
    radar: radarBuckets.map((bucket) => join(input, `radar/ranking_top_${bucket}.csv`)),
  };
  const missing = Object.values(paths)
    .flat()
    .filter((path) => !existsSync(path));
  if (missing.length > 0) {
    throw new CommandError(`元データがありません: ${missing.join("、")}`);
  }
  return paths;
}

/**
 * Radarのドメインごとの、いちばん小さい区切りと、サフィックスの行を読む。
 * 取得に失敗したファイルを取り込まないように、件数が区切りに足りなければエラーを投げる。
 */
async function readRadar(paths: string[], buckets: number[], rules: Set<string>) {
  const radar = new Map<string, number>();
  const suffixes = new Set<string>();
  const seen = new Set<string>();
  for (const [index, path] of paths.entries()) {
    const bucket = buckets[index]!;
    let count = 0;
    for await (const row of readCsv(path)) {
      if (!row.domain) continue;
      count++;
      const host = row.domain.trim().toLowerCase();
      if (seen.has(host)) continue;
      seen.add(host);
      const registrable = registrableDomain(host, rules);
      if (registrable === null) suffixes.add(host);
      const domain = registrable ?? host;
      if (!radar.has(domain)) radar.set(domain, bucket);
    }
    if (count < bucket * (1 - MISSING_TOLERANCE)) {
      throw new CommandError(`Radarのドメインが足りません: ${path}、${count}件`);
    }
  }
  return { radar, suffixes };
}

/** CrUXのドメインごとの、いちばん小さい区切りを読む。 */
async function readCrux(path: string, rules: Set<string>): Promise<Map<string, number>> {
  const crux = new Map<string, number>();
  for await (const { origin, rank } of readCsv(path)) {
    const bucket = Number(rank);
    if (!Number.isInteger(bucket)) {
      throw new CommandError(`CrUXの区切りを数として読めません: ${origin}、${rank}`);
    }
    const { hostname } = new URL(origin!);
    const domain = registrableDomain(hostname, rules) ?? hostname;
    crux.set(domain, Math.min(bucket, crux.get(domain) ?? Infinity));
  }
  return crux;
}

/**
 * 元データのフォルダを読み、monthのドメインをすべて入れ替える。
 * 保存したドメインの数を返す。
 */
export async function importRanking({
  db,
  input,
  month,
  radarBuckets = RADAR_BUCKETS,
}: {
  db: DatabaseSync;
  /** 元データのフォルダ。 */
  input: string;
  /** CrUXの月（YYYY-MM）。 */
  month: string;
  /** Radarのファイルの区切り。テストで小さくする。 */
  radarBuckets?: number[];
}): Promise<number> {
  const paths = inputPaths(input, month, radarBuckets);
  const rules = parseSuffixes(await readFile(paths.suffixes, "utf8"));
  const owners = new Map<string, string>(
    Object.entries(JSON.parse(await readFile(paths.owners, "utf8"))),
  );
  const { radar, suffixes } = await readRadar(paths.radar, radarBuckets, rules);
  const crux = await readCrux(paths.crux, rules);

  const domains = new Set([...radar.keys(), ...crux.keys()]);
  const insert = db.prepare("INSERT INTO domains VALUES (?, ?, ?, ?, ?, ?)");
  transaction(db, () => {
    db.prepare("DELETE FROM domains WHERE month = ?").run(month);
    for (const domain of domains) {
      insert.run(
        month,
        domain,
        radar.get(domain) ?? null,
        crux.get(domain) ?? null,
        Number(suffixes.has(domain)),
        owners.get(domain) ?? null,
      );
    }
  });
  return domains.size;
}
