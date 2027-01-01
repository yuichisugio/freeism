/** @see ./target.ts */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { CommandError } from "./command.ts";
import { fetchScope, readTarget } from "./target.ts";
import { target } from "./testing.ts";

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
      packages: [],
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

  it("知らない項目があれば、その名前と使える項目を示してエラーにする", async () => {
    write('{"name":"hono","keywords":["Hono"],"qiitaTopics":["hono"]}');
    const reading = readTarget(path);
    await expect(reading).rejects.toThrow(CommandError);
    await expect(reading).rejects.toThrow(/知らない項目があります: qiitaTopics\n.*qiitaTags/);
  });

  it.each([
    ["keywords", '[""]'],
    ["zennTopics", '["hono"," \\t　"]'],
  ])("%sに空の文字列があれば、項目の名前を示してエラーにする: %s", async (item, value) => {
    write(`{"name":"hono","${item}":${value}}`);
    const reading = readTarget(path);
    await expect(reading).rejects.toThrow(CommandError);
    await expect(reading).rejects.toThrow(`${item}に空の文字列があります`);
  });

  it.each(['{"repository":"a/b"}', '{"repository":"a/b","path":" "}', '{"path":"src"}'])(
    "translationsにrepositoryかpathがなければ、書き方を示してエラーにする: %s",
    async (translation) => {
      write(`{"name":"vue","translations":[${translation}]}`);
      const reading = readTarget(path);
      await expect(reading).rejects.toThrow(CommandError);
      await expect(reading).rejects.toThrow("translationsには、repositoryとpathを書いてください");
    },
  );

  it("JSONとして読めないファイルと、ないファイルはエラーにする", async () => {
    write('{"name":"hono",}');
    await expect(readTarget(path)).rejects.toThrow(CommandError);
    await expect(readTarget(join(directory, "none.json"))).rejects.toThrow(CommandError);
  });
});

describe("fetchScope", () => {
  const month = { all: false, from: "2026-11", to: "2026-11" } as const;

  it("対象のタグを、小文字にして重なりを除いて返す", () => {
    const honos = target({ devToTags: ["Hono", "hono", "HonoJS"] });
    expect(fetchScope(honos, "devToTags", month)).toEqual({ tags: ["hono", "honojs"] });
    expect(fetchScope(honos, "devToTags", { all: true })).toEqual({ tags: ["hono", "honojs"] });
  });

  it("タグがなければ期間の月を返し、全期間はエラーにする", () => {
    for (const untagged of [target({ keywords: ["Hono"] }), null, undefined]) {
      expect(fetchScope(untagged, "devToTags", month)).toEqual({ from: "2026-11", to: "2026-11" });
      expect(() => fetchScope(untagged, "devToTags", { all: true })).toThrow("devToTags");
    }
  });
});
