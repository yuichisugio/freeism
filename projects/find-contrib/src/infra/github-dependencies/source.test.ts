/** @see ./source.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { CommandError } from "../common/command.ts";
import { openDatabase, upsert } from "../common/database.ts";
import { target } from "../common/testing.ts";
import { readDependencies, readRepositories } from "./source.ts";

const FETCHED_AT = "2026-12-01T00:00:00.000Z";

let directory: string;
let database: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "github-dependencies-"));
  database = join(directory, "github-dependencies.db");
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

/** 名前を変えたリポジトリと、その依存を1件入れる。 */
function seed(fetchedAt = FETCHED_AT) {
  const db = openDatabase(database, new URL("./schema.sql", import.meta.url));
  upsert(db, "repositories", {
    id: "R1",
    name: "honojs/hono",
    stars: 33_777,
    fetched_at: fetchedAt,
  });
  upsert(db, "repository_names", { name: "yusukebe/hono", repository_id: "R1" });
  upsert(db, "repository_names", { name: "honojs/hono", repository_id: "R1" });
  upsert(db, "dependencies", {
    repository_id: "R1",
    path: "package.json",
    manager: "npm",
    package: "esbuild",
    repository: "evanw/esbuild",
  });
  db.close();
}

/** 2026年11月の評価のために読む。 */
const readStars = (...repositories: string[]) =>
  readRepositories(database, target({ repositories }), "2026-11");

describe("readRepositories", () => {
  it("書かれた名前から、大文字と小文字を区別せずに、今の名前とスター数を返す", () => {
    seed();

    expect(readStars("Yusukebe/Hono")).toEqual([{ name: "honojs/hono", stars: 33_777 }]);
  });

  it("同じリポジトリを2つの名前で書いても、1件にする", () => {
    seed();

    expect(readStars("yusukebe/hono", "honojs/hono")).toHaveLength(1);
  });

  it("取得していないリポジトリがあれば、名前と取得のコマンドを示すエラーを投げる", () => {
    seed();
    const read = () => readStars("honojs/hono", "ccusage/ccusage");

    expect(read).toThrow(CommandError);
    expect(read).toThrow(/ccusage\/ccusage[\s\S]*src\/infra\/github-dependencies\/fetch\.ts/);
  });

  it("月が終わる前に読んだスター数は、取得していないものとして扱う", () => {
    seed("2026-11-30T23:59:59.999Z");

    expect(() => readStars("honojs/hono")).toThrow(/honojs\/hono/);
  });

  it("データベースがなければ、取得のコマンドを示すエラーを投げる", () => {
    expect(() => readStars("honojs/hono")).toThrow(/src\/infra\/github-dependencies\/fetch\.ts/);
  });
});

describe("readDependencies", () => {
  it("対象のリポジトリの、今の名前と依存を返す", () => {
    seed();

    expect(readDependencies(database, ["yusukebe/hono"])).toEqual({
      repositories: ["honojs/hono"],
      dependencies: [
        {
          source: "honojs/hono",
          path: "package.json",
          manager: "npm",
          package: "esbuild",
          repository: "evanw/esbuild",
        },
      ],
    });
  });
});
