import { executeIdempotently } from "./idempotency.ts";
import { type AuctionInput, createAuctionInputError, prepareNewAuctions } from "./new-auctions.ts";
import type { PointTermsDependencies } from "./point-terms.ts";
import type { AuctionRepository } from "./ports/auction-repository.ts";
import type { AuctionRooms, WaitUntil } from "./ports/auction-rooms.ts";
import type { IdempotencyResultRepository } from "./ports/idempotency-result-repository.ts";

/**
 * 出品フォームの内容から、1件以上のオークションを一括で作成する。
 * 1件でも条件に合わなければ、全件を作成せずに、全件の誤りを返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#出品api
 */
export async function createAuctions(
  dependencies: PointTermsDependencies & {
    auctions: AuctionRepository;
    auctionRooms: AuctionRooms;
    waitUntil: WaitUntil;
    idempotencyResults: IdempotencyResultRepository;
  },
  {
    userId,
    idempotencyKey,
    auctions: inputs,
  }: { userId: string; idempotencyKey: string; auctions: readonly AuctionInput[] },
) {
  const request = {
    actorUserId: userId,
    operation: "AUCTION_CREATE" as const,
    idempotencyKey,
    payload: inputs,
  };
  return executeIdempotently(dependencies, request, async () => {
    const preparation = await prepareNewAuctions(dependencies, { sellerUserId: userId, inputs });
    if (preparation.outcome === "REJECTED") {
      const { hasTooManyPointsItems, violations } = preparation;
      throw createAuctionInputError([
        ...(hasTooManyPointsItems
          ? [{ field: "auctions", code: "TOO_MANY_POINTS_ITEMS" as const }]
          : []),
        ...violations.map(({ index, path, ...violation }) => ({
          ...violation,
          field: ["auctions", index, ...path].join("."),
        })),
      ]);
    }
    const { auctions } = preparation;
    return {
      responseStatus: 201,
      data: auctions.map(({ id }) => ({ auctionId: id, version: 1 })),
      commit: async (record) => {
        await dependencies.auctions.createAll(auctions, record);
        const { auctionRooms, waitUntil } = dependencies;
        for (const { id } of auctions) waitUntil(auctionRooms.notifyScheduled(id));
      },
    };
  });
}
