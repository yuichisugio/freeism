import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, expect, it } from "vite-plus/test";

import { createUser } from "../../../test/support/auth.ts";
import {
  auctionFactory,
  pointsConnectionFactory,
  settlementFactory,
} from "../../../test/support/factories.ts";
import { D1DueAuctionRepository } from "./due-auction-repository.ts";

/**
 * Cronが起こすオークションの選び方を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#リアルタイム配信
 */

const dueAuctions = new D1DueAuctionRepository(drizzle(env.DB));
const NOW = Date.now();
const minutes = (count: number) => new Date(NOW + count * 60 * 1000);

let sellerUserId: string;
beforeEach(async () => {
  await env.DB.exec("DELETE FROM settlement");
  await env.DB.exec("DELETE FROM auction");
  ({ id: sellerUserId } = await createUser());
});

const createAuction = (overrides: Parameters<typeof auctionFactory.create>[0]) =>
  auctionFactory.create({ sellerUserId, ...overrides });
const findDue = (limit = 100) => dueAuctions.findDueIds(new Date(NOW), limit);

it("開始・終了・精算の期限を過ぎたオークションだけを、期限の古い順に返す", async () => {
  await createAuction({ id: "opening", status: "SCHEDULED", startsAt: minutes(-1) });
  await createAuction({ id: "closing", startsAt: minutes(-9), endsAt: minutes(-3) });
  await createAuction({ id: "settling", status: "CLOSING", startsAt: minutes(-9) });
  await settlementFactory.create({ auctionId: "settling", nextAttemptAt: minutes(-2) });
  // 期限がまだ来ていないか、もう進めるもののないオークション。
  await createAuction({ status: "SCHEDULED", startsAt: minutes(1) });
  await createAuction({ status: "OPEN", endsAt: minutes(1) });
  await createAuction({ status: "CANCELLED", startsAt: minutes(-9), endsAt: minutes(-3) });
  const { id: waiting } = await createAuction({ status: "CLOSING", startsAt: minutes(-9) });
  await settlementFactory.create({ auctionId: waiting, nextAttemptAt: minutes(1) });
  const { id: settled } = await createAuction({ status: "CLOSING", startsAt: minutes(-9) });
  await settlementFactory.create({ auctionId: settled, status: "SETTLED" });

  expect(await findDue()).toEqual(["closing", "settling", "opening"]);
  expect(await findDue(2)).toEqual(["closing", "settling"]);
});

it("終了時刻を過ぎて即時購入の結果を待つ間は、精算の次の試行時刻が来てから1回だけ返す", async () => {
  const { id: buyerUserId } = await createUser();
  const { id: pointsConnectionId } = await pointsConnectionFactory.create({ userId: buyerUserId });
  const createWaiting = async (id: string, nextAttemptAt: Date) => {
    await createAuction({ id, startsAt: minutes(-9), endsAt: minutes(-3) });
    await settlementFactory.create({
      auctionId: id,
      pointsConnectionId,
      quantity: 1,
      nextAttemptAt,
    });
  };
  await createWaiting("not-yet", minutes(1));
  await createWaiting("due", minutes(-1));

  expect(await findDue()).toEqual(["due"]);
});
