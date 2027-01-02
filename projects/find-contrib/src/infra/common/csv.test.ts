/** @see ./csv.ts */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { readCsv } from "./csv.ts";

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "csv-"));
});
afterEach(() => {
  rmSync(directory, { recursive: true });
});

/** 内容をファイルに書いて、すべての行を読む。 */
async function read(content: string | Uint8Array, name = "input.csv") {
  const path = join(directory, name);
  writeFileSync(path, content);
  const rows: Record<string, string>[] = [];
  for await (const row of readCsv(path)) rows.push(row);
  return rows;
}

describe("readCsv", () => {
  it("BOMを除き、見出しを項目の名前にして読む", async () => {
    expect(await read("\uFEFFid,title\r\n1,記事\r\n2,\r\n")).toEqual([
      { id: "1", title: "記事" },
      { id: "2", title: "" },
    ]);
  });

  it("引用符の中の改行、カンマ、二重の引用符を、値として読む", async () => {
    expect(await read('id,title\n1,"a,b\r\n""c"""\n"2",""\n')).toEqual([
      { id: "1", title: 'a,b\r\n"c"' },
      { id: "2", title: "" },
    ]);
  });

  it("最後の行に改行がなくても読む", async () => {
    expect(await read("id,title\n1,a")).toEqual([{ id: "1", title: "a" }]);
    expect(await read("id\n1")).toEqual([{ id: "1" }]);
  });

  it("大きいファイルで、読み取りの区切りが値や文字の途中に来ても、同じように読む", async () => {
    const row = '"あ,""い""\r\n😀",b\r\n';
    const rows = await read(`x,title,other\r\n${`1,${row}`.repeat(20_000)}`);
    expect(rows).toHaveLength(20_000);
    expect(rows.every(({ title, other }) => title === 'あ,"い"\r\n😀' && other === "b")).toBe(true);
  });

  it("gzipで圧縮したファイルも読み、壊れていればエラーを投げる", async () => {
    const bytes = gzipSync("id,title\n1,記事\n");
    expect(await read(bytes, "input.csv.gz")).toEqual([{ id: "1", title: "記事" }]);
    await expect(read(bytes.subarray(0, 20), "input.csv.gz")).rejects.toThrow(
      "unexpected end of file",
    );
  });
});
