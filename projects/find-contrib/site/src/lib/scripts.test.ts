import { access, constants, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

import type { Script } from "./scripts.ts";

const packageRoot = fileURLToPath(new URL("../../../", import.meta.url));
const folders = (await readdir(join(packageRoot, "src"), { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map(({ name }) => name);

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
