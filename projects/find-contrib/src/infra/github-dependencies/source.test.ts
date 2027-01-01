/** @see ./source.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { CommandError } from "../common/command.ts";
import { openDatabase, upsert } from "../common/database.ts";
import { target } from "../common/testing.ts";
import { readDependencies, readRepositories } from "./source.ts";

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
function seed() {
  const db = openDatabase(database, new URL("./schema.sql", import.meta.url));
  upsert(db, "repositories", { id: "R1", name: "honojs/hono", stars: 33_777, fetched_at: "x" });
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

describe("readRepositories", () => {
  it("書かれた名前から、大文字と小文字を区別せずに、今の名前とスター数を返す", () => {
    seed();

    expect(readRepositories(database, target({ repositories: ["Yusukebe/Hono"] }))).toEqual([
      { name: "honojs/hono", stars: 33_777 },
    ]);
  });

  it("同じリポジトリを2つの名前で書いても、1件にする", () => {
    seed();

    const repositories = ["yusukebe/hono", "honojs/hono"];
    expect(readRepositories(database, target({ repositories }))).toHaveLength(1);
  });

  it("取得していないリポジトリがあれば、名前と取得のコマンドを示すエラーを投げる", () => {
    seed();
    const read = () =>
      readRepositories(database, target({ repositories: ["honojs/hono", "ccusage/ccusage"] }));

    expect(read).toThrow(CommandError);
    expect(read).toThrow(/ccusage\/ccusage[\s\S]*src\/infra\/github-dependencies\/fetch\.ts/);
  });

  it("データベースがなければ、取得のコマンドを示すエラーを投げる", () => {
    expect(() => readRepositories(database, target({ repositories: ["honojs/hono"] }))).toThrow(
      /src\/infra\/github-dependencies\/fetch\.ts/,
    );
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
