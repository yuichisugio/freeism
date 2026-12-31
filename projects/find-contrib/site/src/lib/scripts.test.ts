import { access, constants, glob, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

import { promptOf } from "./prompt.ts";
import { siteScripts, type Script } from "./scripts.ts";

const packageRoot = fileURLToPath(new URL("../../../", import.meta.url));
/** script.jsonを置いたフォルダ。 */
const folders = (
  await Array.fromAsync(glob("*/script.json", { cwd: join(packageRoot, "src") }))
).map((path) => dirname(path));

const text = { ja: expect.stringMatching(/./), en: expect.stringMatching(/^[^ぁ-んァ-ヶ一-龠]+$/) };

/** 名前のとおりのフォルダの、script.jsonを読む。 */
const readScript = async (folder: string) =>
  JSON.parse(await readFile(join(packageRoot, "src", folder, "script.json"), "utf8")) as Script;

describe("src/の直下のスクリプト", () => {
  it("算出する5つと、発見する1つを置く", async () => {
    const kinds = await Promise.all(folders.map(async (folder) => [folder, (await readScript(folder)).kind]));

    expect(Object.fromEntries(kinds)).toEqual({
      "article-writer-contrib": "score",
      "dependencies-oss-contrib": "score",
      "github-developer-contrib": "score",
      "github-oss-contrib": "score",
      "oss-contributor-ranking": "score",
      "software-dependencies": "find",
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
    expect(script.rules.length > 0).toBe(script.kind === "score");
  });

  it.each(folders)("%sの手順は、あるフォルダを開き、あるファイルを動かす", async (folder) => {
    const commands = (await readScript(folder)).steps.map(({ command }) => command);
    const opened = commands.find((command) => command.startsWith("cd "))!;
    const directory = join(packageRoot, opened.replace("cd freeism/projects/find-contrib", ""));

    await access(join(packageRoot, "src", folder, "document.md"));
    const files = commands.flatMap((command) => command.match(/(?<=^| )(\.\/)?[\w-]+\.(sh|json)\b/g) ?? []);
    for (const file of files) {
      await access(join(directory, file), file.endsWith(".sh") ? constants.X_OK : constants.R_OK);
    }
  });
});

describe("サイトに載せるスクリプト", () => {
  it("算出するスクリプトを、すべて載せる", async () => {
    const scripts = await Promise.all(folders.map(async (folder) => ({ folder, ...(await readScript(folder)) })));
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
