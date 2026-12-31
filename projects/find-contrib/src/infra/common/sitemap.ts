/**
 * サイトマップを読む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「サービスごとの取得」
 */
import { gunzipSync } from "node:zlib";

import type { Client } from "./client.ts";

/** サイトマップにあるURLを、言語の指定を除いて返す。 */
export async function sitemapLocations(client: Client, url: string): Promise<string[]> {
  const body = (await client.bytes(url, []))!;
  const isGzip = body[0] === 0x1f && body[1] === 0x8b;
  const xml = (isGzip ? gunzipSync(body) : body).toString("utf8");
  return Array.from(xml.matchAll(/<loc>([^<]*)<\/loc>/g), (match) => match[1]!.split("?")[0]!);
}
