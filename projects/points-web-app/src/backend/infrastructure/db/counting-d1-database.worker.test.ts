import { env } from "cloudflare:workers";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vite-plus/test";

import { CountingD1Database, d1CallBudgetOf } from "./counting-d1-database";

/**
 * D1の呼び出しを、文の実行と`batch()`を1回ずつとして数えることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#d1の一括書き込み制約
 */
describe("D1の呼び出しの計数", () => {
  it("文の実行・batch・execを1回ずつ数え、文を作るだけでは数えない", async () => {
    const db = new CountingD1Database(env.DB);
    const statement = db.prepare("SELECT ?1 AS value").bind(1);
    expect(db.callCount).toBe(0);

    expect(await statement.first("value")).toBe(1);
    expect(await statement.first()).toEqual({ value: 1 });
    expect((await statement.all()).results).toEqual([{ value: 1 }]);
    expect(await statement.raw()).toEqual([[1]]);
    expect(await statement.raw({ columnNames: true })).toEqual([["value"], [1]]);
    expect((await statement.run()).success).toBe(true);
    const results = await db.batch([statement, db.prepare("SELECT 2 AS value")]);
    expect(results.map((result) => result.results)).toEqual([[{ value: 1 }], [{ value: 2 }]]);
    await db.exec("SELECT 1");

    expect(db.callCount).toBe(8);
  });

  it("Drizzleの問い合わせとbatchも、1回ずつ数える", async () => {
    const db = new CountingD1Database(env.DB);
    const database = drizzle(db);

    await database.get(sql`SELECT 1`);
    await database.batch([database.run(sql`SELECT 1`), database.all(sql`SELECT 2`)]);

    expect(db.callCount).toBe(2);
  });

  it("予算の残りは、上限から数えた呼び出しを引いた回数にする", async () => {
    const db = new CountingD1Database(env.DB);
    const budget = d1CallBudgetOf(db, 3);

    await db.prepare("SELECT 1").run();

    expect(budget.remainingCalls()).toBe(2);
  });
});
