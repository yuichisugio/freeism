import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { activity, formula, noOverrides, pkg } from "../core/testing.ts";
import { createAutomationFilter } from "../core/accounts.ts";
import { redactSnapshot } from "../snapshot/redact.ts";
import { sampleSnapshot } from "../snapshot/sample.ts";
import { writeSnapshot, type Snapshot } from "../snapshot/snapshot.ts";
import { calculate, limitFormula, readResult, writeResult } from "./calculate.ts";
import { checkCommand, checkResult } from "./check.ts";

/** 試しデータにあるPHPだけを対象にする計算式。 */
const sampleFormula = { ...formula, languages: formula.languages.filter(({ id }) => id === "php") };

/** 計算してから確認する。 */
function check(snapshot: Snapshot, overrides = noOverrides) {
  return checkResult(snapshot, calculate(snapshot, sampleFormula, overrides));
}

/** 指定した数のPHPのOSSがあり、先頭のfailed件の取得に失敗した入力を作る。 */
function failedSnapshot(total: number, failed: number): Snapshot {
  const names = Array.from({ length: total }, (_, i) => `o/r${i}`);
  return {
    ...sampleSnapshot,
    manifest: {
      ...sampleSnapshot.manifest,
      failures: names.slice(0, failed).map((repository) => ({ repository, reason: "timeout" })),
    },
    packages: names.map((name) => pkg({ language: "php", name, repository: name })),
    activities: new Map(names.slice(failed).map((name) => [name, activity(name, { A: 1 })])),
    accounts: [],
  };
}

describe("配分との一致", () => {
  it("非表示と未割当を含めて一致すれば合格にする", () => {
    const snapshot = structuredClone(sampleSnapshot);
    snapshot.activities.get("o/x")!.hidden.commits = 3;
    snapshot.activities.get("o/x")!.anonymousCommits = 2;

    expect(check(snapshot).failures).toEqual([]);
  });

  it("一致しなければ、言語名を付けて不合格にする", () => {
    const result = calculate(sampleSnapshot, sampleFormula, noOverrides);
    result.people[0]!.byLanguage.php!.points += 0.01;

    expect(checkResult(sampleSnapshot, result).failures).toContainEqual(
      expect.stringContaining("PHPの点の合計が配分と一致しません"),
    );
  });
});

describe("試しの結果", () => {
  it("件数を絞った結果は不合格にする", () => {
    const result = calculate(sampleSnapshot, limitFormula(sampleFormula, 1), noOverrides);

    expect(checkResult(sampleSnapshot, result).failures).toEqual([
      "件数を絞った試しの結果です。--limitを付けずに計算してください",
    ]);
  });

  it("対象のない言語があれば不合格にする", () => {
    const { failures } = checkResult(sampleSnapshot, calculate(sampleSnapshot, formula, noOverrides));

    expect(failures).toContainEqual(expect.stringMatching(/^Elixirの点の合計が配分と一致しません：合計0\.000000/));
  });
});

describe("非表示の一覧の適用", () => {
  it("適用していないスナップショットは不合格にし、空の一覧を案内する", () => {
    const snapshot = { ...sampleSnapshot, manifest: { ...sampleSnapshot.manifest, hiddenListApplied: false } };

    expect(check(snapshot).failures).toEqual([expect.stringContaining("空の一覧を指定する")]);
  });
});

describe("計算し直した結果との一致", () => {
  const stale = "スナップショットから計算し直した結果と一致しません。計算をやり直してください";

  it("書いて読み戻した改訂の結果は合格にする", async () => {
    const directory = await mkdtemp(join(tmpdir(), "check-"));
    const target = join(directory, "result");
    await writeResult(target, calculate(sampleSnapshot, sampleFormula, noOverrides, 2));

    const { failures } = checkResult(sampleSnapshot, await readResult(target));
    await rm(directory, { recursive: true });

    expect(failures).toEqual([]);
  });

  it("非表示を適用した後の古い結果は、名前を出さずに不合格にする", () => {
    const result = calculate(sampleSnapshot, sampleFormula, noOverrides);
    const redacted = redactSnapshot(
      sampleSnapshot,
      ["b"],
      createAutomationFilter(sampleSnapshot.accounts, noOverrides, sampleFormula),
    );

    expect(checkResult(redacted, result).failures).toEqual([stale]);
  });
});

describe("checkコマンドの上書きの一覧", () => {
  afterEach(() => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  const listed = { ...noOverrides, human: [{ login: "carol-x", reason: "理由" }] };

  /** listedの上書きで計算した結果を、今の上書きの一覧と比べて確かめ、標準エラーの内容を返す。 */
  async function run(current: typeof noOverrides): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), "check-"));
    const result = calculate(sampleSnapshot, sampleFormula, listed);
    await writeSnapshot(join(directory, "snapshots", sampleSnapshot.manifest.id), sampleSnapshot);
    await writeResult(join(directory, "rankings", result.id), result);
    const overridesPath = join(directory, "overrides.json");
    await writeFile(overridesPath, JSON.stringify(current));
    const errors: string[] = [];
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation((line: string) => void errors.push(line));

    await checkCommand(result.id, { resultsDirectory: directory, overridesPath });
    await rm(directory, { recursive: true });

    return errors.join("\n");
  }

  it("結果の上書きが今の一覧と同じなら合格にする", async () => {
    expect(await run(listed)).toBe("");
    expect(process.exitCode).toBeUndefined();
  });

  it("今の一覧から名前を消して計算し直していなければ、名前を出さずに不合格にする", async () => {
    const errors = await run(noOverrides);

    expect(errors).toContain(
      "結果の上書きの一覧が、今のconfig/overrides.jsonと違います。計算をやり直してください",
    );
    expect(errors).not.toContain("carol-x");
    expect(process.exitCode).toBe(1);
  });
});

describe("取得の失敗", () => {
  it("1つの言語で取得の失敗が1%を超えたら不合格にする", () => {
    expect(check(failedSnapshot(99, 1)).failures).toEqual([
      "PHPの取得できなかったOSSが1%を超えています：99件中1件（1.01%）",
    ]);
  });

  it("ちょうど1%は合格にする", () => {
    expect(check(failedSnapshot(100, 1)).failures).toEqual([]);
  });
});

describe("メールアドレス", () => {
  it("メールアドレスの形の文字列が残っていたら不合格にする", () => {
    const snapshot: Snapshot = {
      ...sampleSnapshot,
      manifest: {
        ...sampleSnapshot.manifest,
        failures: [{ repository: "o/z", reason: "by 1+a@users.noreply.github.com" }],
      },
    };

    const { failures } = check(snapshot);

    expect(failures).toEqual(["メールアドレスの形の文字列があります：スナップショットのmanifestに1件"]);
  });

  it("キーと結果の文字列も調べ、見つけた値は出さない", () => {
    const snapshot = { ...sampleSnapshot, goUsage: { "alice@example.com": { direct: 1, indirect: 1 } } };
    const overrides = { ...noOverrides, human: [{ login: "A", reason: "bob@example.co.jpから連絡" }] };

    const { failures } = check(snapshot, overrides);

    expect(failures).toEqual([
      "メールアドレスの形の文字列があります：スナップショットのgoUsageに1件",
      "メールアドレスの形の文字列があります：結果のoverridesに1件",
    ]);
  });

  it("パッケージ名とバージョンは、拾わない", () => {
    const names = ["@scope/name", "name@1.2.3", "github.com/o/m@v0.0.0-20200101000000-abcdef123456"];
    const snapshot: Snapshot = {
      ...sampleSnapshot,
      packages: [
        ...sampleSnapshot.packages,
        ...names.map((name) => pkg({ language: "php", name, repository: "o/x" })),
      ],
    };

    expect(check(snapshot).failures).toEqual([]);
  });
});

// --------------------------------------------------
// 目視する一覧
// --------------------------------------------------

/** 8人の作者。 */
const authors = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`author${i}`, 1]));

/** PHPのパッケージを作る。 */
function php(repository: string, values: Parameters<typeof pkg>[0] = {}) {
  return pkg({ language: "php", name: repository, repository, ...values });
}

/** 除外、残した小さい対象、2つの統合の組を含む入力。 */
const reviewSnapshot: Snapshot = {
  ...sampleSnapshot,
  packages: [
    ...sampleSnapshot.packages,
    php("o/low", { dependentRepositories: 1, stars: 1 }),
    php("o/dropped"),
    php("o/small", { dependentRepositories: 99, stars: 99 }),
    php("o/popular", { dependentRepositories: 1, stars: 1000, directDependents: 2000 }),
    // 所有者が同じ組と、所有者が違い本体のスター数が少ない組。
    php("o/part", { directDependents: 900 }),
    php("o/whole"),
    php("real/lib", { directDependents: 100, stars: 5000 }),
    php("copy/lib", { stars: 20 }),
    // スター数と総活動量の境目。
    php("o/moved", { stars: 1000 }),
    php("o/active", { stars: 1000 }),
    php("o/modest", { stars: 999 }),
    // GitHubに対応付けられない51件。
    ...Array.from({ length: 51 }, (_, i) =>
      php("", { name: `unmapped-${i}`, repository: null, directDependents: 1000 - i }),
    ),
    pkg({ language: "dart", name: "unmapped-dart", repository: null }),
  ],
  activities: new Map([
    ...sampleSnapshot.activities,
    ["o/small", activity("o/small", { A: 1 })],
    ["o/popular", activity("o/popular", { A: 1 })],
    ["o/part", activity("o/part", authors)],
    ["o/whole", activity("o/whole", { ...authors, extra: 1 })],
    ["real/lib", activity("real/lib", { r1: 1, r2: 1, r3: 1, r4: 1, r5: 1, r6: 1, r7: 1, r8: 1 })],
    ["o/moved", activity("o/moved", { A: 199 })],
    ["o/active", activity("o/active", { A: 200 })],
    ["o/modest", activity("o/modest", { A: 1 })],
    ["copy/lib", activity("copy/lib", { r1: 2, r2: 1, r3: 1, r4: 1, r5: 1, r6: 1, r7: 1, r8: 1 })],
  ]),
};

const reviewOverrides = {
  ...noOverrides,
  excludeRepositories: [{ language: "php" as const, repository: "o/dropped", reason: "理由" }],
};

/** 見出しから次の見出しまでを返す。 */
function section(markdown: string, heading: string): string {
  const [, rest] = markdown.split(`${heading}\n`);
  return rest!.split(/\n#{2,} /)[0]!;
}

describe("review.md", () => {
  const { reviewMarkdown } = checkResult(
    reviewSnapshot,
    calculate(reviewSnapshot, formula, reviewOverrides),
  );

  it("水増しとして除外したものを、上書きを除いて出す", () => {
    const excluded = section(reviewMarkdown, "#### 除外した上位50件");

    expect(excluded).toContain("[o/low](https://github.com/o/low)");
    expect(excluded).not.toContain("o/dropped");
  });

  it("小さいまま残った対象と、スター数で条件2に当てはまらなかった対象を出す", () => {
    const small = section(reviewMarkdown, "#### 利用リポジトリ数とスター数がともに100未満で残った対象");
    const popular = section(
      reviewMarkdown,
      "#### スター数が1,000以上のため、水増しの条件2に当てはまらずに残った対象",
    );

    expect(small).toContain("[o/small]");
    expect(small).not.toContain("[o/x]");
    expect(popular).toContain("[o/popular]");
    expect(popular).not.toContain("[o/small]");
  });

  it("スター数が1,000以上で、総活動量が200未満の対象を出す", () => {
    const quiet = section(reviewMarkdown, "#### スター数が1,000以上で、総活動量が200未満の対象");

    expect(quiet).toContain("| [o/moved](https://github.com/o/moved) | 500 | 1000 | 199 |");
    expect(quiet).not.toContain("[o/active]");
    expect(quiet).not.toContain("[o/modest]");
  });

  it("言語ごとに、GitHubに対応付けられなかった上位50件を出す", () => {
    const heading = "#### GitHubに対応付けられなかった上位50件";
    const phpPart = reviewMarkdown.split("\n### PHP\n")[1]!;
    const dartPart = reviewMarkdown.split("\n### Dart\n")[1]!;

    expect(section(phpPart, heading)).toContain("| unmapped-0 | 1000 |");
    expect(section(phpPart, heading)).toContain("| unmapped-49 | 951 |");
    expect(section(phpPart, heading)).not.toContain("unmapped-50");
    // 対象も除外もない言語でも出す。
    expect(section(dartPart, heading)).toContain("| unmapped-dart | 500 |");
  });

  it("所有者が違い、本体のスター数が少ない組を先頭に置く", () => {
    const rows = section(reviewMarkdown, "## 確認5：統合した組").split("\n").filter((line) => line.includes("]("));

    expect(rows).toEqual([
      "| PHP | [real/lib](https://github.com/real/lib) | [copy/lib](https://github.com/copy/lib) | 5000 | 20 | 100.0% |",
      "| PHP | [o/part](https://github.com/o/part) | [o/whole](https://github.com/o/whole) | 500 | 500 | 100.0% |",
    ]);
  });

  it("全体と言語別の上位の人を、判定の理由と一緒に出す", () => {
    const snapshot = {
      ...sampleSnapshot,
      accounts: [...sampleSnapshot.accounts, { login: "b", id: 2, verdict: "human" as const, reason: "人の理由" }],
    };
    const result = calculate(snapshot, formula, noOverrides);
    const markdown = checkResult(snapshot, result).reviewMarkdown;
    const [b, a] = result.people;

    for (const heading of ["### 全体の上位1,000人", "### PHPの上位100人"]) {
      expect(section(markdown, heading)).toContain(
        [
          `| 1 | [B](https://github.com/B) | ${b!.points.toFixed(2)} | 人の理由 |`,
          `| 2 | [A](https://github.com/A) | ${a!.points.toFixed(2)} |  |`,
        ].join("\n"),
      );
    }
  });
});
