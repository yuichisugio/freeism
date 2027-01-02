/** @see ./evaluate.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { openDatabase, upsert } from "../../infra/common/database.ts";
import { target } from "../../infra/common/testing.ts";
import { evaluateLibrary } from "./evaluate.ts";

const directory = mkdtempSync(join(tmpdir(), "find-contrib-library-"));
const database = join(directory, "package-registry.db");
afterAll(() => rmSync(directory, { recursive: true }));

const db = openDatabase(
  database,
  new URL("../../infra/package-registry/schema.sql", import.meta.url),
);
for (const [name, month, downloads, basis] of [
  ["npm:hono", "2026-11", 1_000_000, "month"],
  ["npm:hono", "2026-10", 5, "month"],
  ["homebrew:hono", "2026-11", 200_000, "recent"],
] as const) {
  upsert(db, "downloads", { package: name, month, downloads, basis, fetched_at: "2026-12-01" });
}
db.close();

const evaluate = (packages: string[], repositories: { name: string; stars: number }[]) =>
  evaluateLibrary({ database, month: "2026-11", target: target({ packages }), repositories });

describe("evaluateLibrary", () => {
  it("指定した月の使われ方を足し、いちばん多いスター数を使う", () => {
    const result = evaluate(
      ["npm:hono", "homebrew:hono"],
      [
        { name: "honojs/middleware", stars: 100 },
        { name: "honojs/hono", stars: 10_000 },
      ],
    );
    expect(result).toEqual({
      name: "hono",
      month: "2026-11",
      repositories: ["honojs/middleware", "honojs/hono"],
      // 100 × 2 ÷ 3 + 30 ÷ 2
      points: 81.666667,
      usage: 2,
      stars: 10_000,
      packages: [
        { package: "npm:hono", downloads: 1_000_000, basis: "month", baseline: 1_000_000 },
        { package: "homebrew:hono", downloads: 200_000, basis: "recent", baseline: 200_000 },
      ],
    });
  });

  it("同じパッケージを2回書いても、1回だけ足す", () => {
    expect(evaluate(["npm:hono", "npm:hono"], [])).toMatchObject({ usage: 1, points: 50 });
  });

  it("packagesが空なら、ダウンロード数を読まずに、スター数だけで点を付ける", () => {
    const result = evaluateLibrary({
      database: join(directory, "none.db"),
      month: "2026-11",
      target: target(),
      repositories: [{ name: "honojs/hono", stars: 10_000 }],
    });
    expect(result).toMatchObject({ points: 15, usage: 0, packages: [] });
  });

  it("リポジトリがなければ、スター数は0とする", () => {
    expect(evaluate(["npm:hono"], [])).toMatchObject({ points: 50, stars: 0, repositories: [] });
  });

  it("取得していないパッケージがあれば、取得のコマンドを示す", () => {
    expect(() => evaluate(["npm:hono", "npm:other"], [])).toThrow(
      /npm:other[^]*node src\/infra\/package-registry\/fetch\.ts --month 2026-11/,
    );
  });
});
