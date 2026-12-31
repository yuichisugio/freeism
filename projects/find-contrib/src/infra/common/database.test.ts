/** @see ./database.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { databasePath, openDatabase, readDatabase, transaction, upsert } from "./database.ts";

const schema = new URL("./schema.sql", import.meta.url);
const unit = { kind: "author", name: "a", status: "done", fetched_at: "2026-12-01T00:00:00.000Z" };

/** unitsの全行を読む。 */
function units(db: ReturnType<typeof openDatabase>) {
  return db.prepare("SELECT * FROM units").all();
}

describe("databasePath", () => {
  it("サービスのresultsフォルダを指す", () => {
    expect(databasePath("zenn")).toMatch(/\/src\/infra\/zenn\/results\/zenn\.db$/);
  });
});

describe("openDatabase", () => {
  it("フォルダを作り、開き直しても保存した行を読める", () => {
    const folder = mkdtempSync(join(tmpdir(), "find-contrib-"));
    const path = join(folder, "results", "zenn.db");
    const db = openDatabase(path, schema);
    upsert(db, "units", unit);
    db.close();
    openDatabase(path, schema).close();

    const reader = readDatabase(path, "取得のコマンド");
    expect(units(reader)).toEqual([unit]);
    expect(() => upsert(reader, "units", unit)).toThrow(/readonly/);
    reader.close();
    rmSync(folder, { recursive: true });
  });
});

describe("transaction", () => {
  it("戻り値を返して、書き込みを残す", () => {
    const db = openDatabase(":memory:", schema);
    expect(transaction(db, () => (upsert(db, "units", unit), 1))).toBe(1);
    expect(units(db)).toEqual([unit]);
  });

  it("トランザクションの途中で失敗したら、何も残さない", () => {
    const db = openDatabase(":memory:", schema);
    expect(() =>
      transaction(db, () => {
        upsert(db, "units", unit);
        throw new Error("失敗");
      }),
    ).toThrow("失敗");
    expect(units(db)).toEqual([]);
  });
});

describe("upsert", () => {
  it("同じ主キーの行は、新しい値で上書きする", () => {
    const db = openDatabase(":memory:", schema);
    upsert(db, "units", unit);
    upsert(db, "units", { ...unit, status: "unavailable" });
    expect(units(db)).toEqual([{ ...unit, status: "unavailable" }]);
  });
});

describe("readDatabase", () => {
  it("データベースがなければ、取得のコマンドを案内する", () => {
    expect(() => readDatabase("/none/zenn.db", "node src/infra/zenn/fetch.ts --all")).toThrow(
      /fetch\.ts --all/,
    );
  });
});
