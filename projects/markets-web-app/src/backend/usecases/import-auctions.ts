import { type AuctionImportRow, prepareAuctionImport } from "./auction-import.ts";
import { executeIdempotently } from "./idempotency.ts";
import type { PointTermsDependencies } from "./point-terms.ts";
import type { AuctionRepository } from "./ports/auction-repository.ts";
import type { IdempotencyResultRepository } from "./ports/idempotency-result-repository.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 本人がプレビューで確認したCSVの全行を、オークションとして一括で作成する。
 * 現在の条件で検証し直し、確認した内容から変わっていれば、1件も作成せずに再確認を求める。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#csv出品
 */
export async function importAuctions(
  dependencies: PointTermsDependencies & {
    auctions: AuctionRepository;
    idempotencyResults: IdempotencyResultRepository;
  },
  {
    userId,
    idempotencyKey,
    validationHash,
    rows,
  }: {
    userId: string;
    idempotencyKey: string;
    /** 本人が確認したプレビューの`validationHash`。 */
    validationHash: string;
    rows: readonly AuctionImportRow[];
  },
) {
  const request = {
    actorUserId: userId,
    operation: "AUCTION_IMPORT" as const,
    idempotencyKey,
    // 行番号はCSVの書き方で変わるため、照合の対象にしない。
    payload: { validationHash, auctions: rows.map(({ input }) => input) },
  };
  return executeIdempotently(dependencies, request, async () => {
    const current = await prepareAuctionImport(dependencies, { userId, rows });
    if (current.validationHash !== validationHash) throw new UseCaseError("CONFIRMATION_CHANGED");
    const { auctions } = current;
    return {
      responseStatus: 201,
      data: auctions.map(({ id }) => ({ auctionId: id, version: 1 })),
      commit: (record) => dependencies.auctions.createAll(auctions, record),
    };
  });
}
