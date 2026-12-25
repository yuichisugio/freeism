import BigNumber from "bignumber.js";
import { env } from "cloudflare:workers";
import { count, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { expect, it, vi } from "vite-plus/test";

import type { NewAuction } from "../../../usecases/ports/auction-repository.ts";
import { createUser } from "../../../test/support/auth.ts";
import { auctionFactory } from "../../../test/support/factories.ts";
import { auction } from "../schema/auction.ts";
import { notification } from "../schema/notification.ts";
import { D1AuctionRepository } from "./auction-repository.ts";

const db = drizzle(env.DB);
const auctions = new D1AuctionRepository(db);

/** 1,000件の出品と、それを保存する関数を用意する。 */
async function setUp() {
  const { id: sellerUserId } = await createUser();
  const rows: NewAuction[] = Array.from({ length: 1000 }, (_, index) => ({
    id: nanoid(),
    sellerUserId,
    providerId: "points-local",
    packageNames: [],
    pointPackageComponents: [
      {
        evaluationCriterionId: "x",
        weight: 1,
        minimumUnit: "1",
        buyNowEnabled: true,
        publicName: '"引用符"',
      },
    ],
    title: `商品${index}`,
    description: "説明".repeat(1000),
    externalUrls: [],
    quantity: 1,
    startsAt: new Date(1),
    endsAt: new Date(2),
    buyNowPriceTickCount: new BigNumber("123456789012345678901234567890"),
    extensionThresholdSeconds: null,
    extensionDurationSeconds: null,
    maxExtensions: null,
  }));
  const save = (newAuctions: NewAuction[]) =>
    auctions.createAll(newAuctions, {
      actorUserId: sellerUserId,
      operation: "AUCTION_IMPORT",
      idempotencyKey: "key",
      payloadHash: "hash",
      responseStatus: 201,
      data: [],
      createdAt: new Date(),
    });
  const countSaved = async () => {
    const [row] = await db
      .select({ value: count() })
      .from(auction)
      .where(eq(auction.sellerUserId, sellerUserId));
    return row!.value;
  };
  return { rows, save, countSaved };
}

it("1つの値を1,500,000バイト以下に分け、全件を値を変えずに保存する", async () => {
  const { rows, save, countSaved } = await setUp();
  const bind = vi.spyOn(Object.getPrototypeOf(env.DB.prepare("SELECT 1")), "bind");

  await save(rows);

  // 手元のD1は、1つの値の上限を超えても受け付けるため、渡した大きさを確かめる。
  const sizes = bind.mock.calls.flat().map((value) => Buffer.byteLength(String(value)));
  bind.mockRestore();
  expect(Math.max(...sizes)).toBeGreaterThan(1_000_000);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(1_500_000);

  expect(await countSaved()).toBe(1000);
  const last = rows.at(-1)!;
  const saved = await db.select().from(auction).where(eq(auction.id, last.id)).get();
  expect(saved).toMatchObject({
    title: last.title,
    description: last.description,
    pointPackageComponents: last.pointPackageComponents,
    maxExtensions: null,
  });
  expect(saved!.buyNowPriceTickCount!.toFixed()).toBe("123456789012345678901234567890");
});

it("最後の1件だけが保存できなくても、全件を取り消す", async () => {
  const { rows, save, countSaved } = await setUp();

  await expect(save([...rows, { ...rows[0]!, id: nanoid(), quantity: 0 }])).rejects.toThrow();

  expect(await countSaved()).toBe(0);
});

it("読んだ後に編集されたオークションは取り消さず、通知も作らない", async () => {
  const { id: sellerUserId } = await createUser();
  const read = await auctionFactory.create({ sellerUserId, status: "SCHEDULED" });
  await db.update(auction).set({ version: 2 }).where(eq(auction.id, read.id));

  expect(await auctions.cancelScheduled(read, { notifiesSeller: true })).toBe(false);

  const saved = await db.select().from(auction).where(eq(auction.id, read.id)).get();
  expect(saved).toMatchObject({ status: "SCHEDULED", version: 2 });
  const notifications = await db
    .select()
    .from(notification)
    .where(eq(notification.recipientUserId, sellerUserId));
  expect(notifications).toEqual([]);
});
