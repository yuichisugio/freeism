import { calculatePackageTick } from "../domain/point-package-components.ts";
import { type AuctionImportRow, prepareAuctionImport } from "./auction-import.ts";
import type { PointTermsDependencies } from "./point-terms.ts";

/**
 * CSVの全行を検証し、本人が確認する内容を行の順に返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#csv出品
 */
export async function previewAuctionImport(
  dependencies: PointTermsDependencies,
  request: { userId: string; rows: readonly AuctionImportRow[] },
) {
  const { auctions, validationHash } = await prepareAuctionImport(dependencies, request);
  const displayNames = new Map(
    dependencies.pointsProviders.map(({ providerId, displayName }) => [providerId, displayName]),
  );
  return {
    validationHash,
    rows: request.rows.map(({ row, input }, index) => {
      const { providerId, packageNames, pointPackageComponents } = auctions[index]!;
      return {
        row,
        title: input.title,
        hasDescription: input.description !== null,
        quantity: input.quantity,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        buyNowPrice: input.buyNowPrice,
        extensionThresholdSeconds: input.extensionThresholdSeconds,
        extensionDurationSeconds: input.extensionDurationSeconds,
        maxExtensions: input.maxExtensions,
        pointsConnectionId: input.pointsConnectionId,
        providerDisplayName: displayNames.get(providerId)!,
        packageNames,
        components: pointPackageComponents.map(
          ({ evaluationCriterionId, publicName, weight, minimumUnit }) => ({
            evaluationCriterionId,
            name: publicName,
            weight,
            minimumUnit,
          }),
        ),
        packageTick: calculatePackageTick(pointPackageComponents),
      };
    }),
  };
}
