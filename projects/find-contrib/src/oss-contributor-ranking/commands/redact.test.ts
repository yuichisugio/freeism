import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { activity, formula, noOverrides, pkg } from "../core/testing.ts";
import { sampleSnapshot } from "../snapshot/sample.ts";
import { readSnapshot, writeSnapshot, type Snapshot } from "../snapshot/snapshot.ts";
import { applyHiddenList, readHiddenList, redactDirectory } from "./redact.ts";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "redact-"));
});
afterEach(async () => {
  await rm(directory, { recursive: true });
});

/** 一覧のファイルを書いて、パスを返す。 */
async function writeList(text: string): Promise<string> {
  const path = join(directory, "hidden.txt");
  await writeFile(path, text);
  return path;
}

describe("readHiddenList", () => {
  it("前後の空白を除き、空行と#の行を飛ばす", async () => {
    const path = await writeList("# 依頼\r\n  Alice \r\n\r\n  # メモ\r\nbob-2\r\n");

    expect(await readHiddenList(path)).toEqual(["Alice", "bob-2"]);
  });

  it.each(["@alice", "https://github.com/alice", "alice # 依頼"])(
    "GitHub名でない行「%s」は、行番号だけを出して止める",
    async (line) => {
      const path = await writeList(`bob\n${line}\n`);

      const error = await readHiddenList(path).then(
        () => undefined,
        (reason: Error) => reason,
      );

      expect(error!.message).toContain("2行目");
      expect(error!.message).not.toContain("alice");
    },
  );

  it("リポジトリの中の一覧は、止める", async () => {
    await mkdir(join(directory, "repository"));
    // 名前の先頭が同じだけの隣のフォルダは、中とみなさない。
    await mkdir(join(directory, "repo"));
    const path = join(directory, "repository/hidden.txt");
    await writeFile(path, "alice\n");

    await expect(readHiddenList(path, join(directory, "repository"))).rejects.toThrow("リポジトリの外");
    await expect(readHiddenList(path, join(directory, "repo"))).resolves.toEqual(["alice"]);
  });

  it("このリポジトリのファイルは、止める", async () => {
    await expect(readHiddenList(join(import.meta.dirname, "redact.test.ts"))).rejects.toThrow("リポジトリの外");
  });
});

// --------------------------------------------------
// スナップショットの置き換え
// --------------------------------------------------

/** 8人の作者がいる部品。 */
const authors = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`author${i}`, 1]));

/** 部品のo/partが、本体のo/wholeに統合される入力。 */
const splitSnapshot: Snapshot = {
  ...sampleSnapshot,
  packages: ["o/part", "o/whole"].map((name) => pkg({ language: "php", name, repository: name })),
  activities: new Map([
    ["o/part", activity("o/part", authors)],
    ["o/whole", activity("o/whole", { ...authors, other: 5 })],
  ]),
};

/** スナップショットを書いて置き換え、出力した行と読み直した内容を返す。 */
async function redact(snapshot: Snapshot, logins: string[], overrides = noOverrides) {
  await writeSnapshot(directory, snapshot);
  const lines: string[] = [];

  await redactDirectory(directory, logins, formula, overrides, (line) => lines.push(line));

  return { output: lines.join("\n"), saved: await readSnapshot(directory) };
}

describe("redactDirectory", () => {
  it("スナップショットを置き換え、名前を出さずに件数を出す", async () => {
    const { output, saved } = await redact(sampleSnapshot, ["a", "nobody"]);

    expect(saved.activities.get("o/x")!.contributors.map((c) => c.login)).toEqual(["B", "release-bot"]);
    expect(output).toBe("非表示：一覧2件のうち、活動があったのは1件");
  });

  it("上書きの一覧にある人は、名前を出さずに件数を出し、消すように案内する", async () => {
    const overrides = {
      ...noOverrides,
      automation: [{ login: "Release-Bot", reason: "理由" }],
      human: [{ login: "carol-x", reason: "理由" }],
    };

    const { output } = await redact(sampleSnapshot, ["release-bot", "CAROL-X", "nobody"], overrides);

    expect(output).toContain(
      "一覧の人が2件あります。すべてのスナップショットに適用した後で、上書きの一覧からも名前を消し、計算し直してください",
    );
    expect(output.toLowerCase()).not.toContain("release-bot");
    expect(output.toLowerCase()).not.toContain("carol-x");
  });

  it("統合の組が変わったら、変わった組を出して上書きを案内し、置き換える", async () => {
    const { output, saved } = await redact(splitSnapshot, ["author0"]);

    expect(saved.activities.get("o/part")!.contributors).toHaveLength(7);
    expect(output).toContain("統合しなくなった組：php o/part → o/whole");
    expect(output).toContain("merge");
    expect(output).not.toContain("author0");
  });
});

describe("applyHiddenList", () => {
  it("自動化かを判定できない人がいれば、名前を含まない例外で止める", () => {
    // 上書きにあった人は判定がないので、上書きから先に消すとこうなる。
    const snapshot = {
      ...sampleSnapshot,
      activities: new Map([["o/x", activity("o/x", { "Carol-Bot": 1 })]]),
    };

    let error: Error | undefined;
    try {
      applyHiddenList(snapshot, ["carol-bot"], formula, noOverrides, () => {});
    } catch (reason) {
      error = reason as Error;
    }

    expect(error!.message).toContain("自動化かを判定できない人がいます");
    expect(error!.message).toContain("元に戻して");
    expect(error!.message.toLowerCase()).not.toContain("carol");
    expect(error!.cause).toBeUndefined();
  });
});
