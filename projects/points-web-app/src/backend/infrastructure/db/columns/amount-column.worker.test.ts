import BigNumber from "bignumber.js";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { integer, sqliteTable } from "drizzle-orm/sqlite-core";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { amount } from "./amount-column";

/**
 * 金額の列の保存と読み出しを確かめるための表。
 */
const amountProbe = sqliteTable("amount_probe", {
  id: integer("id").primaryKey(),
  value: amount("value").notNull(),
});

const db = drizzle(env.DB);

let lastId = 0;

beforeAll(async () => {
  await env.DB.prepare(
    "CREATE TABLE amount_probe (id INTEGER PRIMARY KEY, value TEXT NOT NULL)",
  ).run();
});

/**
 * D1へ保存した生の文字列を読む。
 */
async function readStoredText(id: number): Promise<string | null> {
  return env.DB.prepare("SELECT value FROM amount_probe WHERE id = ?").bind(id).first("value");
}

/**
 * 金額の列の、D1への保存と読み出しを確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
describe("金額の列", () => {
  it.each([
    ["1234.5000", "1234.5"],
    ["0.0001", "0.0001"],
    ["-1.2500", "-1.25"],
    ["-0.0000", "0"],
    ["900719925474.0991", "900719925474.0991"],
    ["123456789012345678901234567890.1234", "123456789012345678901234567890.1234"],
    ["-123456789012345678901234567890.1234", "-123456789012345678901234567890.1234"],
  ])("%s を正規化した %s で保存し、同じ値で読み出す", async (input, stored) => {
    const id = ++lastId;

    await db.insert(amountProbe).values({ id, value: new BigNumber(input) });
    const row = await db.select().from(amountProbe).where(eq(amountProbe.id, id)).get();

    expect(await readStoredText(id)).toBe(stored);
    expect(row?.value.toFixed()).toBe(stored);
  });

  it.each([
    ["整数部31桁", new BigNumber("1000000000000000000000000000000")],
    ["小数部5桁", new BigNumber("0.00001")],
    ["NaN", new BigNumber(Number.NaN)],
    ["Infinity", new BigNumber(Number.POSITIVE_INFINITY)],
  ])("%sの値は保存を拒否する", async (_, value) => {
    const id = ++lastId;

    await expect(async () => {
      await db.insert(amountProbe).values({ id, value });
    }).rejects.toThrow(RangeError);
    expect(await readStoredText(id)).toBeNull();
  });

  it.each(["1e3", "1,000", "01", ""])(
    "書式の誤った保存値 %j は読み出しを拒否する",
    async (text) => {
      const id = ++lastId;
      await env.DB.prepare("INSERT INTO amount_probe (id, value) VALUES (?, ?)")
        .bind(id, text)
        .run();

      await expect(async () => {
        await db.select().from(amountProbe).where(eq(amountProbe.id, id)).get();
      }).rejects.toThrow(RangeError);
    },
  );
});
