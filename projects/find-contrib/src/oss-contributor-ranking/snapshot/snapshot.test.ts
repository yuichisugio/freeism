import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { readJsonLines, writeJsonLines } from "./files.ts";
import { sampleSnapshot } from "./sample.ts";
import { readSnapshot, writeSnapshot } from "./snapshot.ts";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "snapshot-"));
});
afterEach(async () => {
  await rm(directory, { recursive: true });
});

/** 読んだ行を配列にする。 */
async function readAll(path: string): Promise<unknown[]> {
  const rows: unknown[] = [];
  for await (const row of readJsonLines(path)) rows.push(row);
  return rows;
}

describe("writeJsonLines", () => {
  it("分割して届く長い行と、改行に似た文字を、そのまま読み戻す", async () => {
    const path = join(directory, "rows.jsonl.gz");
    const rows = [{ text: "あ".repeat(100_000) }, { text: "a\u2028b\u2029c\nd\re" }, { text: "" }];

    await writeJsonLines(path, rows);

    expect(await readAll(path)).toEqual(rows);
    expect(await readdir(directory)).toEqual(["rows.jsonl.gz"]);
  });

  it("ファイルがなければ、読み込みが失敗する", async () => {
    await expect(readAll(join(directory, "none.jsonl.gz"))).rejects.toThrow("ENOENT");
  });
});

describe("writeSnapshot", () => {
  it("書いたスナップショットを、同じ内容で読み戻す", async () => {
    const target = join(directory, "2027-01-15");

    await writeSnapshot(target, sampleSnapshot);

    expect(await readSnapshot(target)).toEqual(sampleSnapshot);
  });

  it("既存のスナップショットを置き換える", async () => {
    const replaced = { ...sampleSnapshot, packages: [], accounts: [] };

    await writeSnapshot(directory, sampleSnapshot);
    await writeSnapshot(directory, replaced);

    expect(await readSnapshot(directory)).toEqual(replaced);
  });

  it("途中で止まれば既存の内容を残し、次の実行は成功する", async () => {
    const target = join(directory, "2027-01-15");
    await writeSnapshot(target, sampleSnapshot);
    // 最後に書くaccountsで、JSONにできない値を使って止める。
    const broken = {
      ...sampleSnapshot,
      packages: [],
      accounts: [{ login: "x", id: 1n as unknown as number, verdict: "human" as const, reason: "理由" }],
    };

    await expect(writeSnapshot(target, broken)).rejects.toThrow("BigInt");
    expect(await readSnapshot(target)).toEqual(sampleSnapshot);

    const replaced = { ...sampleSnapshot, packages: [] };
    await writeSnapshot(target, replaced);
    expect(await readSnapshot(target)).toEqual(replaced);
    expect(await readdir(directory)).toEqual(["2027-01-15"]);
  });
});
