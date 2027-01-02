/**
 * OpenAlexの公開スナップショットの、ファイルの一覧と文献を読む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「OpenAlex」
 * @see ./api.test.ts
 */
import type { Client } from "../common/client.ts";
import { openParquet, readLeaf } from "./parquet.ts";
import { authorNumber, packIds, type Works } from "./works.ts";

const ORIGIN = "https://openalex.s3.amazonaws.com/";
const FOLDER = `${ORIGIN}data/parquet/works/`;
export const MANIFEST_URL = `${FOLDER}manifest.json`;

/** スナップショットのファイル1つ。 */
export type SnapshotFile = { name: string; url: string; size: number };

/** スナップショットの日付と、文献のファイルの一覧を読む。 */
export async function readManifest(
  client: Client,
): Promise<{ date: string; files: SnapshotFile[] }> {
  const { date, files } = (await client.json<{
    date: string;
    files: { url: string; meta: { content_length: number; record_count: number } }[];
  }>(MANIFEST_URL, []))!;
  return {
    date,
    files: files
      .filter(({ meta }) => meta.record_count > 0)
      .map(({ url, meta }) => {
        const address = url.replace("s3://openalex/", ORIGIN);
        const name = address.slice(FOLDER.length).replace(".parquet", "").replaceAll("/", "_");
        return { name, url: address, size: meta.content_length };
      }),
  };
}

/** URLの末尾の番号（https://openalex.org/W123の123）を返す。 */
function idOf(bytes: Uint8Array): number {
  let start = bytes.length;
  while (start > 0 && bytes[start - 1]! >= 48 && bytes[start - 1]! <= 57) start--;
  let id = 0;
  for (let i = start; i < bytes.length; i++) id = id * 10 + bytes[i]! - 48;
  return id;
}

/**
 * ファイル1つの文献を読む。
 * 撤回されたもの、表紙や目次などの付属物、論文の目録の外から足されたもの（xpac）、年のないものは捨てる。
 */
export async function readWorks(client: Client, { url, size }: SnapshotFile): Promise<Works> {
  const file = await openParquet(client, url, size);
  const ids: number[] = [];
  const years: number[] = [];
  const typeNames: string[] = [];
  const types: number[] = [];
  const subfields: number[] = [];
  const referenceCounts: number[] = [];
  const references: number[] = [];
  const authorCounts: number[] = [];
  const authors: number[] = [];

  for (const group of file.metadata.row_groups) {
    const [id, year, type, xpac, retracted, paratext, subfield, reference, author] =
      await Promise.all([
        readLeaf<number>(file, group, "id", idOf),
        readLeaf<number>(file, group, "publication_year"),
        readLeaf<string>(file, group, "type"),
        readLeaf<boolean>(file, group, "is_xpac"),
        readLeaf<boolean>(file, group, "is_retracted"),
        readLeaf<boolean>(file, group, "is_paratext"),
        readLeaf<number>(file, group, "primary_topic.subfield.id", idOf),
        readLeaf<number>(file, group, "referenced_works.list.element", idOf),
        readLeaf<number>(file, group, "authorships.list.element.author.id", idOf),
      ]);

    let referenceEnd = 0;
    let authorEnd = 0;
    for (let row = 0; row < id.values.length; row++) {
      const referenceStart = referenceEnd;
      const authorStart = authorEnd;
      referenceEnd += reference.counts[row]!;
      authorEnd += author.counts[row]!;
      if (xpac.values[row] || retracted.values[row] || paratext.values[row]) continue;
      if (!year.values[row]) continue;

      const typeName = type.values[row] ?? "";
      if (!typeNames.includes(typeName)) typeNames.push(typeName);
      ids.push(id.values[row]!);
      years.push(year.values[row]!);
      types.push(typeNames.indexOf(typeName));
      subfields.push(subfield.values[row] ?? 0);
      referenceCounts.push(referenceEnd - referenceStart);
      for (let i = referenceStart; i < referenceEnd; i++) references.push(reference.values[i] ?? 0);
      authorCounts.push(authorEnd - authorStart);
      for (let i = authorStart; i < authorEnd; i++) authors.push(authorNumber(author.values[i]));
    }
  }

  return {
    ids: packIds(ids),
    years: Uint16Array.from(years),
    typeNames,
    types: Uint8Array.from(types),
    subfields: Uint16Array.from(subfields),
    referenceCounts: Uint32Array.from(referenceCounts),
    references: packIds(references),
    authorCounts: Uint32Array.from(authorCounts),
    authors: Uint32Array.from(authors),
  };
}
