/** @see ./target.ts */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { CommandError } from "./command.ts";
import { readTarget } from "./target.ts";

const directory = mkdtempSync(join(tmpdir(), "find-contrib-target-"));
const path = join(directory, "target.json");
const write = (text: string) => writeFileSync(path, text);
afterAll(() => rmSync(directory, { recursive: true }));

describe("readTarget", () => {
  it("書いた項目を読み、ない項目は空の配列にする", async () => {
    write('{"name":"hono","zennTopics":["hono"]}');
    await expect(readTarget(path)).resolves.toEqual({
      name: "hono",
      repositories: [],
      keywords: [],
      zennTopics: ["hono"],
      qiitaTags: [],
      devToTags: [],
      stackOverflowTags: [],
      openCollective: [],
      chromeExtensions: [],
      translations: [],
    });
  });

  it.each(['{"zennTopics":["hono"]}', '{"name":""}', "null"])(
    "nameがなければエラーにする: %s",
    async (text) => {
      write(text);
      await expect(readTarget(path)).rejects.toThrow(CommandError);
    },
  );

  it.each([
    ["keywords", '[""]'],
    ["zennTopics", '["hono"," \\t　"]'],
  ])("%sに空の文字列があれば、項目の名前を示してエラーにする: %s", async (item, value) => {
    write(`{"name":"hono","${item}":${value}}`);
    const reading = readTarget(path);
    await expect(reading).rejects.toThrow(CommandError);
    await expect(reading).rejects.toThrow(`${item}に空の文字列があります`);
  });

  it("JSONとして読めないファイルと、ないファイルはエラーにする", async () => {
    write('{"name":"hono",}');
    await expect(readTarget(path)).rejects.toThrow(CommandError);
    await expect(readTarget(join(directory, "none.json"))).rejects.toThrow(CommandError);
  });
});
