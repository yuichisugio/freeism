/**
 * 4つの元データを取得し、import-files.tsが読む形のファイルで置く。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「サービスの順位」
 * @see ./download.test.ts
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { type Client, createClient } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { daysInMonths } from "../common/period.ts";
import { RADAR_BUCKETS, sourcePaths } from "./import-files.ts";

const RADAR_URL = "https://api.cloudflare.com/client/v4/radar/datasets";
const CRUX_URL = "https://raw.githubusercontent.com/zakird/crux-top-lists/main/data/global";
const OWNERS_URL =
  "https://raw.githubusercontent.com/duckduckgo/tracker-radar/main/build-data/generated/domain_map.json";
const SUFFIXES_URL = "https://publicsuffix.org/list/public_suffix_list.dat";

/** 区切りごとの、ある週のRadarのファイル。 */
type RadarDataset = { id: number; meta: { top: number; targetDateEnd: string } };

/** RadarのAPIを読むクライアントの設定を返す。 */
export const radarOptions = (token: string): Parameters<typeof createClient>[0] => ({
  requestsPerSecond: 2,
  headers: () => ({ Authorization: `Bearer ${token}` }),
  // トークンの形が違うと400、権限が足りないと403になり、取り直しても直らない。
  stopReason: async ({ status }) =>
    status === 400 || status === 403
      ? `Radarを読めません（状態コード ${status}）。CLOUDFLARE_API_TOKENの値と、アカウントのRadarの読み取りの権限を確かめてください。`
      : undefined,
});

/**
 * monthの元データを取得して、outputのフォルダに置く。
 * Radarは、月の末日までに終わった、最新の週のものにする。
 * CrUXの月のファイルがまだなければ、ほかを読む前にエラーを投げる。
 */
export async function downloadSources({
  radar,
  files,
  month,
  output,
  radarBuckets = RADAR_BUCKETS,
}: {
  /** RadarのAPIを読むクライアント。 */
  radar: Client;
  /** 公開のファイルを読む、トークンを付けないクライアント。 */
  files: Client;
  /** CrUXの月（YYYY-MM）。 */
  month: string;
  output: string;
  /** Radarのファイルの区切り。テストで小さくする。 */
  radarBuckets?: number[];
}): Promise<void> {
  const paths = sourcePaths(output, month, radarBuckets);
  await mkdir(dirname(paths.radar[0]!), { recursive: true });

  const crux = await files.bytes(`${CRUX_URL}/${month.replace("-", "")}.csv.gz`);
  if (!crux) throw new CommandError(`CrUXの${month}のファイルは、まだ公開されていません。`);
  await writeFile(paths.crux, crux);

  await writeFile(paths.suffixes, (await files.bytes(SUFFIXES_URL, []))!);
  const domains = (await files.json<Record<string, { entityName: string }>>(OWNERS_URL, []))!;
  const owners = Object.entries(domains).map(([domain, { entityName }]) => [domain, entityName]);
  await writeFile(paths.owners, JSON.stringify(Object.fromEntries(owners)));

  const lastDay = daysInMonths(month, month).at(-1)!;
  const list = await radar.json<{ result: { datasets: RadarDataset[] } }>(
    `${RADAR_URL}?datasetType=RANKING_BUCKET&date=${lastDay}&limit=${radarBuckets.length}`,
    [],
  );
  for (const [index, bucket] of radarBuckets.entries()) {
    const dataset = list!.result.datasets.find(({ meta }) => meta.top === bucket);
    if (!dataset) throw new CommandError(`Radarの${lastDay}までの上位${bucket}件がありません。`);
    console.log(`Radarの${dataset.meta.targetDateEnd}までの週の、上位${bucket}件を読みます`);
    await writeFile(paths.radar[index]!, (await radar.bytes(`${RADAR_URL}/${dataset.id}`, []))!);
  }
}
