import { access, constants, glob, readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

import { promptOf } from "./prompt.ts";
import { siteScripts, type Script } from "./scripts.ts";

const packageRoot = fileURLToPath(new URL("../../../", import.meta.url));
/** script.jsonを置いたフォルダの、src/からのパス。 */
const folders = (
  await Array.fromAsync(glob("{*,calc-contrib/*}/script.json", { cwd: join(packageRoot, "src") }))
).map((path) => dirname(path));
/** 共通の式で採点する評価のフォルダ。 */
const evaluations = folders.filter((folder) => folder.startsWith("calc-contrib/"));

const text = { ja: expect.stringMatching(/./), en: expect.stringMatching(/^[^ぁ-んァ-ヶ一-龠]+$/) };

/**
 * 設定にある数を、すべて返す。
 * 状態ごとの倍率は、要約に1つずつ書かないので、同じ値を1つにする。
 */
const numbersIn = (config: object): string[] =>
  Object.entries(config).flatMap(([key, value]) => {
    if (typeof value === "number") return [String(value)];
    if (typeof value !== "object") return [];
    return key === "state" ? [...new Set(numbersIn(value))] : numbersIn(value);
  });

/** 名前のとおりのフォルダの、script.jsonを読む。 */
const readScript = async (folder: string) =>
  JSON.parse(await readFile(join(packageRoot, "src", folder, "script.json"), "utf8")) as Script;

describe("script.json", () => {
  it("算出する14のスクリプトを置く", async () => {
    const kinds = await Promise.all(
      folders.map(async (folder) => [folder, (await readScript(folder)).kind]),
    );

    expect(Object.fromEntries(kinds)).toEqual({
      "calc-contrib/admin-open-collective": "score",
      "calc-contrib/answer-stack-overflow": "score",
      "calc-contrib/article-dev-to": "score",
      "calc-contrib/article-qiita": "score",
      "calc-contrib/article-zenn": "score",
      "calc-contrib/code-github": "score",
      "calc-contrib/extension-chrome-web-store": "score",
      "calc-contrib/sponsor-github": "score",
      "calc-contrib/sponsor-open-collective": "score",
      "calc-contrib/translation-github": "score",
      "calc-contrib/vulnerability-github": "score",
      "github-oss-contrib": "score",
      "oss-contributor-ranking": "score",
      "software-dependencies": "score",
    });
  });

  it.each(folders)("%sは、サイトに使う説明を日英で持つ", async (folder) => {
    const script = await readScript(folder);

    expect(script).toEqual({
      kind: script.kind,
      target: expect.stringMatching(/^(people|oss)$/),
      name: text,
      summary: text,
      ...(script.kind === "score" && { axis: text }),
      tools: expect.arrayContaining([expect.any(String)]),
      pointsCsv: expect.any(Boolean),
      ask: text,
      steps: script.steps.map(() => ({ name: text, command: expect.stringMatching(/./) })),
      rules: script.rules.map(() => text),
    });
    expect(script.rules.length > 0).toBe(script.kind !== "find");
  });

  it.each(folders)("%sの手順は、あるフォルダを開き、あるファイルを動かす", async (folder) => {
    const commands = (await readScript(folder)).steps.map(({ command }) => command);
    const opened = commands.find((command) => command.startsWith("cd "))!;
    const directory = join(packageRoot, opened.replace("cd freeism/projects/find-contrib", ""));

    await access(join(packageRoot, "src", folder, "document.md"));
    const created = commands.flatMap((command) => command.match(/(?<=> )[\w-]+\.json/g) ?? []);
    const files = commands.flatMap((command) => command.match(/(?<=^| )[\w./-]+\.(sh|json|ts)\b/g) ?? []);
    for (const file of files) {
      if (created.includes(file)) continue;
      await access(join(directory, file), file.endsWith(".sh") ? constants.X_OK : constants.R_OK);
    }
  });

  it.each(evaluations)("%sは、対象のファイルを作り、最後に自分のmain.tsを動かす", async (folder) => {
    const commands = (await readScript(folder)).steps.map(({ command }) => command);

    expect(commands).toContain("cd freeism/projects/find-contrib");
    expect(commands.at(-1)).toMatch(new RegExp(`^node src/${folder}/main\\.ts --`));
    for (const [index, command] of commands.entries()) {
      if (!command.includes("--target ")) continue;
      expect(commands.slice(0, index).join("\n")).toContain("> target.json");
    }
  });

  it.each(folders)("%sの手順は、同じ月を取得して計算する", async (folder) => {
    const commands = (await readScript(folder)).steps.map(({ command }) => command);

    expect(new Set(commands.join("\n").match(/\d{4}-\d{2}/g)).size).toBeLessThanOrEqual(1);
  });

  it.each(evaluations)("%sの式の要約の数は、config.jsonの値と過不足なく合う", async (folder) => {
    const { rules } = await readScript(folder);
    const values = numbersIn(
      JSON.parse(await readFile(join(packageRoot, "src", folder, "config.json"), "utf8")),
    );

    for (const locale of ["ja", "en"] as const) {
      const rest = rules.flatMap(
        (rule) => rule[locale].replaceAll(",", "").match(/\d+(\.\d+)?/g) ?? [],
      );
      for (const value of values) {
        expect(rest, locale).toContain(value);
        rest.splice(rest.indexOf(value), 1);
      }
      // 残りは、同じ値をもう一度書いたものと、0点、1件、星5つの満点だけ。
      const constants = folder.includes("extension") ? ["0", "1", "5"] : ["0", "1"];
      expect([...values, ...constants], locale).toEqual(expect.arrayContaining(rest));
    }
  });
});

describe("サイトに載せるスクリプト", () => {
  it("算出するスクリプトを、すべて載せる", async () => {
    const scripts = await Promise.all(
      folders.map(async (folder) => ({ folder: basename(folder), ...(await readScript(folder)) })),
    );
    const scoring = scripts.filter(({ kind }) => kind === "score");

    expect(siteScripts.map(({ folder }) => folder).toSorted()).toEqual(
      scoring.map(({ folder }) => folder).toSorted(),
    );
    for (const script of scoring) {
      expect(siteScripts.find(({ folder }) => folder === script.folder)).toMatchObject(script);
    }
  });

  it("プロンプトに、聞くこと、手順、守ること、点の決まり、終わったらすることを書く", () => {
    for (const script of siteScripts) {
      const prompt = promptOf(script, "ja");

      expect(prompt).toContain(`最初に、${script.ask.ja}を私に聞いてください。`);
      for (const { command } of script.steps) expect(prompt).toContain(command);
      for (const rule of script.rules) expect(prompt).toContain(rule.ja);
      expect(prompt).toContain("道具を入れる前に、私に確認する");
      expect(prompt).toContain("失敗したら、結果を作らずに、エラーの内容を伝える");
      expect(prompt.includes("Pointsに登録するCSV")).toBe(script.pointsCsv);
      expect(promptOf(script, "en")).not.toMatch(/[ぁ-んァ-ヶ一-龠]/);
    }
  });

  it("共通のプロンプトは、どのスクリプトを使うかを先に聞く", () => {
    const prompt = promptOf(null, "ja");
    for (const { name } of siteScripts) expect(prompt).toContain(name.ja);
    expect(prompt).not.toContain("点の決まり");
  });
});
