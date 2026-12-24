import { createHash } from "node:crypto";

import { type AuctionInput, prepareNewAuctions } from "./new-auctions.ts";
import type { PointTermsDependencies } from "./point-terms.ts";
import type { NewAuction } from "./ports/auction-repository.ts";
import { UseCaseError } from "./use-case-error.ts";

/** 書式の検証と正規化を済ませた、CSVの1行。 */
export interface AuctionImportRow {
  /** CSVの行番号。見出しを1行目とする。 */
  row: number;
  input: AuctionInput;
}

/**
 * CSVの全行をPointsの現在の情報と照らして検証し、保存できるオークションと、確認した内容のハッシュを返す。
 * 1行でも誤りがあれば、全行の誤りを行番号と列名を付けて返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#csv出品
 */
export async function prepareAuctionImport(
  dependencies: PointTermsDependencies,
  { userId, rows }: { userId: string; rows: readonly AuctionImportRow[] },
): Promise<{ auctions: NewAuction[]; validationHash: string }> {
  const preparation = await prepareNewAuctions(dependencies, {
    sellerUserId: userId,
    inputs: rows.map(({ input }) => input),
  });
  if (preparation.outcome === "REJECTED") {
    const { hasTooManyPointsItems, violations } = preparation;
    throw new UseCaseError("VALIDATION_FAILED", {
      errors: [
        ...(hasTooManyPointsItems
          ? [{ field: "file", code: "TOO_MANY_POINTS_ITEMS" as const }]
          : []),
        ...mergeCellErrors(
          violations.map(({ index, path, ...violation }) => ({
            ...violation,
            row: rows[index]!.row,
            field: String(path[0]),
          })),
        ),
      ],
    });
  }
  const { auctions } = preparation;
  return { auctions, validationHash: hashConfirmation(rows, auctions) };
}

/** 1つのセルに並べた複数の品目から生じた、同じ行・列・コードの誤りを1つにまとめる。 */
export function mergeCellErrors<CellError extends { row: number; field: string; code: string }>(
  errors: readonly CellError[],
): CellError[] {
  return [
    ...new Map(
      errors.map((error) => [`${error.row}:${error.field}:${error.code}`, error]),
    ).values(),
  ];
}

// --------------------------------------------------

/**
 * プレビューに表示する、対象・条件・金額のハッシュを求める。
 * `packageTick`は、構成する評価軸から決まるため含めない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#csvの要求形式と容量上限
 */
function hashConfirmation(
  rows: readonly AuctionImportRow[],
  auctions: readonly NewAuction[],
): string {
  const confirmed = auctions.map((auction, index) => {
    const { pointsConnectionId, buyNowPrice } = rows[index]!.input;
    return [
      auction.title,
      auction.description !== null,
      auction.quantity,
      auction.startsAt,
      auction.endsAt,
      buyNowPrice,
      auction.extensionThresholdSeconds,
      auction.extensionDurationSeconds,
      auction.maxExtensions,
      pointsConnectionId,
      auction.providerId,
      auction.packageNames,
      auction.pointPackageComponents.map(
        ({ evaluationCriterionId, publicName, weight, minimumUnit }) => [
          evaluationCriterionId,
          publicName,
          weight,
          minimumUnit,
        ],
      ),
    ];
  });
  return createHash("sha256").update(JSON.stringify(confirmed)).digest("hex");
}
