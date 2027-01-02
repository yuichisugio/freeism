/**
 * Parquetのファイルから、要る列だけを通信して読む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「OpenAlex」
 * @see ./api.test.ts
 */
import { type FileMetaData, parquetMetadataAsync, type RowGroup } from "hyparquet";
import { readColumn } from "hyparquet/src/column.js";
import { DEFAULT_PARSERS } from "hyparquet/src/convert.js";
import { getMaxDefinitionLevel, getSchemaPath } from "hyparquet/src/schema.js";

import type { Client } from "../common/client.ts";

/** 1つの列の値。 */
export type Column<T> = {
  /** 行の順に並べた値。リストの列では、すべての行の要素を続けて並べる。 */
  values: (T | undefined)[];
  /** リストの列の、行ごとの要素の数。 */
  counts: Uint32Array;
};

/** 読むParquetのファイル。 */
export type ParquetFile = { url: string; metadata: FileMetaData; client: Client };

/** ファイルの末尾にある、列の位置の一覧を読む。 */
export async function openParquet(client: Client, url: string, size: number): Promise<ParquetFile> {
  const slice = (start: number, end = size) => client.range(url, start, end);
  return { url, client, metadata: await parquetMetadataAsync({ byteLength: size, slice }) };
}

/**
 * 1つの行グループの、1つの列を読む。
 * nameは、入れ子の名前を「.」でつないだもの。
 * 文字列は、parseで値にする。
 */
export async function readLeaf<T>(
  { url, metadata, client }: ParquetFile,
  { columns, num_rows }: RowGroup,
  name: string,
  parse: (bytes: Uint8Array) => unknown = DEFAULT_PARSERS.stringFromBytes,
): Promise<Column<T>> {
  const chunk = columns.find(({ meta_data }) => meta_data?.path_in_schema.join(".") === name);
  if (!chunk?.meta_data) throw new Error(`${url} に、列 ${name} がありません`);

  const meta = chunk.meta_data;
  const start = Number(meta.dictionary_page_offset ?? meta.data_page_offset);
  const bytes = await client.range(url, start, start + Number(meta.total_compressed_size));
  const schemaPath = getSchemaPath(metadata.schema, meta.path_in_schema);
  const rows = Number(num_rows);
  const { data, definitionLevels, repetitionLevels } = readColumn(
    { view: new DataView(bytes), offset: 0 },
    { groupStart: 0, selectStart: 0, selectEnd: rows, groupRows: rows },
    {
      ...meta,
      pathInSchema: meta.path_in_schema,
      element: schemaPath.at(-1)!.element,
      schemaPath,
      parsers: { ...DEFAULT_PARSERS, stringFromBytes: parse as (bytes: Uint8Array) => string },
    },
  );

  const values: (T | undefined)[] = [];
  const counts = new Uint32Array(rows);
  // 入れ子でない列は、空の値も含めて、行の順に並んで返る。
  if (!definitionLevels) {
    for (const page of data)
      for (const value of page) values.push((value as T | null) ?? undefined);
    return { values, counts };
  }

  // 入れ子の列は、空でない値だけが返り、どこが空かとどこで行が変わるかは、段の数で分かる。
  const filled = getMaxDefinitionLevel(schemaPath);
  const repeated = schemaPath.findIndex(({ element }) => element.repetition_type === "REPEATED");
  const entry = repeated < 0 ? 0 : getMaxDefinitionLevel(schemaPath.slice(0, repeated + 1));
  let row = -1;
  let page = 0;
  let position = 0;
  for (let i = 0; i < definitionLevels.length; i++) {
    if (!repetitionLevels?.[i]) row++;
    const level = definitionLevels[i]!;
    if (level < entry) continue;
    counts[row]!++;
    if (level < filled) {
      values.push(undefined);
      continue;
    }
    while (position === data[page]!.length) {
      page++;
      position = 0;
    }
    values.push(data[page]![position++] as T);
  }
  return { values, counts };
}
