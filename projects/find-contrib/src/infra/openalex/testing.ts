/**
 * テスト用の、偽のスナップショットと、小さな文献のファイル。
 *
 * fixtures/works.parquetは、本物と同じ列の形で作った8件の文献で、5件と3件の行グループに分かれている。
 */
import { readFileSync } from "node:fs";

import { createClient } from "../common/client.ts";
import { MANIFEST_URL } from "./api.ts";
import { packIds, type Works } from "./works.ts";

const PARQUET = readFileSync(new URL("./fixtures/works.parquet", import.meta.url));

/**
 * 同じ中身のファイルがnames分ある、偽のスナップショットを作る。
 * 一覧の最後には、中身が0件のファイルを置く。
 */
export function fakeSnapshot(names: string[], date = "2026-10-14") {
  const requests: string[] = [];
  const entry = (name: string, count: number) => ({
    url: `s3://openalex/data/parquet/works/${name}.parquet`,
    meta: { content_length: PARQUET.length, record_count: count },
  });
  const files = [...names.map((name) => entry(name, 8)), entry("updated_date=2026-10-01/empty", 0)];
  const send = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === MANIFEST_URL) return Response.json({ date, files });
    requests.push(url);
    const [, start, end] = new Headers(init?.headers).get("range")!.match(/^bytes=(\d+)-(\d+)$/)!;
    return new Response(PARQUET.subarray(Number(start), Number(end) + 1), { status: 206 });
  };
  const client = createClient({ requestsPerSecond: 1e6, fetch: send as typeof fetch });
  return { client, requests };
}

/** テストで書く文献。 */
export type TestWork = {
  id: number;
  year: number;
  type?: string;
  subfield?: number;
  references?: number[];
  /** 著者の番号。 */
  authors?: number[];
};

/** 文献の1ファイル分を作る。 */
export function works(list: TestWork[]): Works {
  const typeNames = [...new Set(list.map(({ type = "article" }) => type))];
  return {
    ids: packIds(list.map(({ id }) => id)),
    years: Uint16Array.from(list, ({ year }) => year),
    typeNames,
    types: Uint8Array.from(list, ({ type = "article" }) => typeNames.indexOf(type)),
    subfields: Uint16Array.from(list, ({ subfield = 1702 }) => subfield),
    referenceCounts: Uint32Array.from(list, ({ references = [] }) => references.length),
    references: packIds(list.flatMap(({ references = [] }) => references)),
    authorCounts: Uint32Array.from(list, ({ authors = [] }) => authors.length),
    authors: Uint32Array.from(list.flatMap(({ authors = [] }) => authors)),
  };
}
