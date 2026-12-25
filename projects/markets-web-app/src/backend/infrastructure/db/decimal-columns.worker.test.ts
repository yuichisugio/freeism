import BigNumber from "bignumber.js";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vite-plus/test";

import { createUser } from "../../test/support/auth.ts";
import { auctionFactory } from "../../test/support/factories.ts";
import { auction } from "./schema/auction.ts";

const db = drizzle(env.DB);

/**
 * 金額と価格刻みの個数を、桁を失わずに十進数文字列で保存することを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
describe("十進数の列", () => {
  it.each([
    ["1234.5000", "1234.5"],
    ["-0.0000", "0"],
    ["900719925474.0991", "900719925474.0991"],
    ["999999999999999999999999999999.9999", "999999999999999999999999999999.9999"],
  ])("金額 %s を %s で保存し、同じ値で読み出す", async (input, stored) => {
    const { id: sellerUserId } = await createUser();
    const { id } = await auctionFactory.create({
      sellerUserId,
      currentPrice: new BigNumber(input),
    });

    const text = await env.DB.prepare("SELECT current_price FROM auction WHERE id = ?")
      .bind(id)
      .first("current_price");
    const [row] = await db.select().from(auction).where(eq(auction.id, id));

    expect(text).toBe(stored);
    expect(row?.currentPrice.eq(stored)).toBe(true);
  });

  it("指定しない現在価格は0とする", async () => {
    const { id: sellerUserId } = await createUser();
    const row = await auctionFactory.create({ sellerUserId });

    expect(row.currentPrice.toFixed()).toBe("0");
  });

  it("整数部が30桁を超える価格刻みの個数も、全桁を保存する", async () => {
    const { id: sellerUserId } = await createUser();
    const tickCount = "9999999999999999999999999999999999";
    const row = await auctionFactory.create({
      sellerUserId,
      buyNowPriceTickCount: new BigNumber(tickCount),
    });

    expect(row.buyNowPriceTickCount?.toFixed()).toBe(tickCount);
  });

  it.each([
    ["整数部31桁の金額", { currentPrice: new BigNumber("1e30") }],
    ["小数部5桁の金額", { currentPrice: new BigNumber("0.00001") }],
    ["負の金額", { currentPrice: new BigNumber(-1) }],
    ["数でない金額", { currentPrice: new BigNumber(Number.NaN) }],
    ["整数でない価格刻みの個数", { buyNowPriceTickCount: new BigNumber("1.5") }],
    ["負の価格刻みの個数", { buyNowPriceTickCount: new BigNumber(-1) }],
  ])("%sは保存しない", async (_, values) => {
    const { id: sellerUserId } = await createUser();

    await expect(auctionFactory.create({ sellerUserId, ...values })).rejects.toThrow(RangeError);
  });
});
