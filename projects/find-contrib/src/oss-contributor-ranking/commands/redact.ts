import { readFile, realpath } from "node:fs/promises";
import { join, relative, sep } from "node:path";

import { createAutomationFilter } from "../core/accounts.ts";
import type { Formula } from "../core/formula.ts";
import type { Merge } from "../core/targets.ts";
import type { Overrides } from "../core/types.ts";
import { redactSnapshot } from "../snapshot/redact.ts";
import { readSnapshot, writeSnapshot, type Snapshot } from "../snapshot/snapshot.ts";
import { calculate, limitFormula, readConfig, rootDirectory } from "./calculate.ts";

const repositoryRoot = join(rootDirectory, "../../../..");

/** 一覧の1行に書けるGitHub名の形。 */
const LOGIN_PATTERN = /^[\w-]+(\[bot\])?$/;

// --------------------------------------------------
// 非表示にする人の一覧
// --------------------------------------------------

/**
 * 1行に1つのGitHub名を書いた、非表示にする人の一覧を読む。
 * 空行と#で始まる行は飛ばす。
 * 例外の文には、一覧の名前を含めない。
 * @throws 一覧がリポジトリの中にあるときと、GitHub名の形でない行があるとき。
 * @see ../../../docs/specification/v0.2/main.ja.md 個人情報と非表示の依頼
 * @see ./redact.test.ts
 */
export async function readHiddenList(path: string, root = repositoryRoot): Promise<string[]> {
  const fromRoot = relative(await realpath(root), await realpath(path));
  if (fromRoot !== ".." && !fromRoot.startsWith(`..${sep}`)) {
    throw new Error("非表示にする人の一覧は公開リポジトリに置かないので、リポジトリの外に置いてください");
  }

  const lines = (await readFile(path, "utf8")).split("\n").map((line) => line.trim());

  return lines.flatMap((line, index) => {
    if (line === "" || line.startsWith("#")) return [];
    // 形の違う行は誰にも一致せず、名前が消し残るので止める。
    if (!LOGIN_PATTERN.test(line)) {
      throw new Error(`一覧の${index + 1}行目がGitHub名の形ではありません。GitHub名だけを書いてください`);
    }
    return [line];
  });
}

/** 一覧の人数と、そのうちスナップショットに活動がある人数を、名前を含めずに表す。 */
function hiddenSummary({ activities }: Snapshot, logins: string[]): string {
  const names = new Set(logins.map((login) => login.toLowerCase()));
  const found = new Set(
    [...activities.values()]
      .flatMap(({ contributors }) => contributors.map(({ login }) => login.toLowerCase()))
      .filter((name) => names.has(name)),
  );

  return `非表示：一覧${names.size}件のうち、活動があったのは${found.size}件`;
}

// --------------------------------------------------
// 一覧の適用
// --------------------------------------------------

/**
 * スナップショットから一覧の人を除き、件数を知らせる。
 * 上書きの一覧は結果と公開リポジトリに入るので、一覧の人があれば消すように案内する。
 * 出力には名前を含めない。
 * @throws 一覧に、自動化かを判定できない人がいるとき。
 * @see ../../../docs/specification/v0.2/main.ja.md 個人情報と非表示の依頼
 * @see ./redact.test.ts
 */
export function applyHiddenList(
  snapshot: Snapshot,
  logins: string[],
  formula: Formula,
  overrides: Overrides,
  log: (line: string) => void,
): Snapshot {
  log(hiddenSummary(snapshot, logins));

  const names = new Set(logins.map((login) => login.toLowerCase()));
  const overridden = new Set(
    [...overrides.automation, ...overrides.human]
      .map(({ login }) => login.toLowerCase())
      .filter((name) => names.has(name)),
  );
  if (overridden.size > 0) {
    log(
      `config/overrides.jsonのautomationかhumanに、一覧の人が${overridden.size}件あります。` +
        "すべてのスナップショットに適用した後で、上書きの一覧からも名前を消し、計算し直してください",
    );
  }

  const isAutomation = createAutomationFilter(snapshot.accounts, overrides, formula);
  return redactSnapshot(snapshot, logins, (login) => {
    try {
      return isAutomation(login);
    } catch {
      // 元の例外の文には名前があるので、causeにも残さない。
      throw new Error(
        "一覧に、自動化かを判定できない人がいます。" +
          "上書きの一覧（config/overrides.json）から先に名前を消した場合は、元に戻してから実行してください",
      );
    }
  });
}

// --------------------------------------------------
// 置き換え
// --------------------------------------------------

/** 統合した組を、言語、部品、本体で表す。 */
function mergedPairs(merged: Merge[]): string[] {
  return merged.map(({ language, repository, into }) => `${language} ${repository} → ${into}`);
}

/**
 * フォルダのスナップショットから一覧の人を除いて、置き換える。
 * 人が減ると分割コピーの判定が変わりうるので、統合の組が変わったら知らせる。
 * 非表示を優先するため、比較より先に置き換える。
 * @see ../../../docs/specification/v0.2/main.ja.md 個人情報と非表示の依頼
 * @see ./redact.test.ts
 */
export async function redactDirectory(
  directory: string,
  logins: string[],
  formula: Formula,
  overrides: Overrides,
  log: (line: string) => void = console.error,
): Promise<void> {
  const snapshot = await readSnapshot(directory);
  const redacted = applyHiddenList(snapshot, logins, formula, overrides, log);
  await writeSnapshot(directory, redacted);

  const before = mergedPairs(calculate(snapshot, formula, overrides).merged);
  const after = mergedPairs(calculate(redacted, formula, overrides).merged);
  const changes = [
    ...before.filter((pair) => !after.includes(pair)).map((pair) => `統合しなくなった組：${pair}`),
    ...after.filter((pair) => !before.includes(pair)).map((pair) => `新しく統合した組：${pair}`),
  ];
  if (changes.length === 0) return;

  for (const change of changes) log(change);
  log(
    "ほかの人の点が変わらないように、config/overrides.jsonで元の判定に固定してください" +
      "（統合しなくなった組はmerge、新しく統合した組はseparate）",
  );
}

// --------------------------------------------------
// コマンド
// --------------------------------------------------

/**
 * results/snapshots/のスナップショットから、一覧の人を除く。
 * @see ../cli.ts
 */
export async function redactCommand(options: {
  snapshot: string;
  list: string;
  formula: string;
  limit?: number;
}): Promise<void> {
  const logins = await readHiddenList(options.list);
  const { formula, overrides } = await readConfig(options.formula);
  const directory = join(rootDirectory, "results/snapshots", options.snapshot);

  await redactDirectory(
    directory,
    logins,
    options.limit ? limitFormula(formula, options.limit) : formula,
    overrides,
  );
  console.log(directory);
}
