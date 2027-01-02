/** @see ./download.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { openDatabase } from "../common/database.ts";
import { downloadSources, radarOptions } from "./download.ts";
import { importRanking } from "./import-files.ts";
import { readDomains } from "./source.ts";

const directory = mkdtempSync(join(tmpdir(), "find-contrib-download-"));
afterAll(() => rmSync(directory, { recursive: true }));

const BUCKETS = [2, 3];
const RADAR = "https://api.cloudflare.com/client/v4/radar/datasets";

/** URLごとの応答。 */
const responses: Record<string, () => Response> = {
  [`${RADAR}?datasetType=RANKING_BUCKET&date=2026-11-30&limit=2`]: () =>
    Response.json({
      result: {
        datasets: [
          { id: 12, meta: { top: 3, targetDateEnd: "2026-11-30" } },
          { id: 11, meta: { top: 2, targetDateEnd: "2026-11-30" } },
        ],
      },
    }),
  [`${RADAR}/11`]: () => new Response("domain\ngoogle.com\nexample.co.jp\n"),
  [`${RADAR}/12`]: () => new Response("domain\ngoogle.com\nexample.co.jp\na.com\n"),
  "https://raw.githubusercontent.com/zakird/crux-top-lists/main/data/global/202611.csv.gz": () =>
    new Response(gzipSync("origin,rank\nhttps://www.google.com,1000\n")),
  "https://raw.githubusercontent.com/duckduckgo/tracker-radar/main/build-data/generated/domain_map.json":
    () =>
      Response.json({
        "google.com": { entityName: "Google LLC", aliases: ["Google"], displayName: "Google" },
      }),
  "https://publicsuffix.org/list/public_suffix_list.dat": () => new Response("com\njp\nco.jp\n"),
};

/**
 * 偽の応答で取得し、送った通信を返す。
 * changesのURLは、応答を置き換える。
 */
async function download(month: string, changes: Record<string, () => Response> = {}) {
  const requests: { url: string; authorization: string | null }[] = [];
  const send = (async (url: string, init?: RequestInit) => {
    requests.push({ url, authorization: new Headers(init?.headers).get("authorization") });
    const respond = changes[url] ?? responses[url];
    return respond ? respond() : new Response(null, { status: 404 });
  }) as typeof fetch;
  const options = { fetch: send, sleep: async () => {} };
  const output = join(directory, month);
  const result = downloadSources({
    radar: createClient({ ...radarOptions("secret"), ...options, requestsPerSecond: 1000 }),
    files: createClient({ requestsPerSecond: 1000, ...options }),
    month,
    output,
    radarBuckets: BUCKETS,
  });
  return { result, requests, output };
}

describe("downloadSources", () => {
  it("4つの元データを、Radarは月末までの最新の週で、取り込める形で置く", async () => {
    const { result, output } = await download("2026-11");
    await result;

    const database = join(directory, "service-ranking.db");
    const db = openDatabase(database, new URL("./schema.sql", import.meta.url));
    await importRanking({ db, input: output, month: "2026-11", radarBuckets: BUCKETS });
    db.close();
    expect(readDomains(database, "2026-11")).toEqual([
      { domain: "a.com", radar: 3, crux: null, isSuffix: false, owner: null },
      { domain: "example.co.jp", radar: 2, crux: null, isSuffix: false, owner: null },
      { domain: "google.com", radar: 2, crux: 1000, isSuffix: false, owner: "Google LLC" },
    ]);
  });

  it("トークンを、CloudflareのAPIにだけ送る", async () => {
    const { result, requests } = await download("2026-11");
    await result;
    expect(requests).toHaveLength(6);
    for (const { url, authorization } of requests) {
      expect(authorization, url).toBe(url.startsWith(RADAR) ? "Bearer secret" : null);
    }
  });

  it("CrUXの月のファイルがなければ、Radarを読まずに、その月を示して止まる", async () => {
    const { result, requests } = await download("2026-12");
    await expect(result).rejects.toThrow("2026-12");
    expect(requests).toHaveLength(1);
  });

  it.each([400, 403])(
    "Radarが%iを返したら、取り直さずに、要る権限を示して止まる",
    async (status) => {
      const url = `${RADAR}?datasetType=RANKING_BUCKET&date=2026-11-30&limit=2`;
      const { result, requests } = await download("2026-11", {
        [url]: () => new Response("{}", { status }),
      });
      await expect(result).rejects.toThrow(/CLOUDFLARE_API_TOKEN.*Radar/);
      expect(requests.filter((request) => request.url === url)).toHaveLength(1);
    },
  );
});
