import {
  type ExtensionRule,
  findMissingExtensionFields,
} from "../../shared/utils/extension-rule.ts";
import { toPriceTickCount } from "../../shared/utils/price.ts";
import { findEditRejection } from "../domain/auction-status.ts";
import { type AuctionViolation, findAuctionViolations } from "../domain/auction-terms.ts";
import { calculatePackageTick } from "../domain/point-package-components.ts";
import { type AuctionInput, createAuctionInputError } from "./new-auctions.ts";
import {
  type PointSelection,
  type PointTermsDependencies,
  type ResolvedPointTerms,
  resolvePointTerms,
} from "./point-terms.ts";
import type { AuctionRepository, StoredAuction } from "./ports/auction-repository.ts";
import type { AuctionRooms, WaitUntil } from "./ports/auction-rooms.ts";
import { type InputViolation, UseCaseError } from "./use-case-error.ts";

interface AuctionUpdate {
  userId: string;
  auctionId: string;
  /** 編集を始めたときの`version`。 */
  expectedVersion: number;
  /** 変更する項目。省いた項目は変えない。 */
  changes: Partial<Omit<AuctionInput, keyof PointSelection>>;
  /** 入札ポイントを変える場合に指定する、名義とパッケージ・評価軸。 */
  pointSelection?: PointSelection;
}

/**
 * 作成者が、開始前のオークションを編集する。
 * 入札ポイントを変えない編集では、Pointsから取得せず、保存済みの計算条件で検証する。
 * 即決価格を変えない編集では、即決価格のポイント額を保つ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#設定項目の更新
 */
export async function updateAuction(
  dependencies: PointTermsDependencies & {
    auctions: AuctionRepository;
    auctionRooms: AuctionRooms;
    waitUntil: WaitUntil;
  },
  request: AuctionUpdate,
): Promise<{ auctionId: string; version: number }> {
  const { userId, auctionId, expectedVersion, changes, pointSelection } = request;
  const current = await dependencies.auctions.find(auctionId);
  if (!current) throw new UseCaseError("RESOURCE_NOT_FOUND");
  if (current.sellerUserId !== userId) throw new UseCaseError("PERMISSION_DENIED");
  const rejection = findEditRejection(current, new Date());
  if (rejection) throw new UseCaseError(rejection);
  if (current.version !== expectedVersion) throw new UseCaseError("VERSION_CONFLICT");

  const stored = readStoredTerms(current);
  const { resolved, errors: selectionErrors } = pointSelection
    ? await resolveSelection(dependencies, { userId, pointSelection })
    : { resolved: stored, errors: [] };

  const {
    buyNowPrice = current.buyNowPriceTickCount?.times(stored.terms.packageTick).toFixed() ?? null,
    ...contentChanges
  } = changes;
  const content = { ...current, ...contentChanges, buyNowPrice };
  const now = new Date();
  const errors = [
    ...selectionErrors,
    ...[
      ...findCombinationViolations(content),
      ...findAuctionViolations(content, resolved?.terms ?? null, now),
    ].map(toInputViolation),
  ];
  if (!resolved || errors.length > 0) throw createAuctionInputError(errors);

  const { providerId, packageNames, terms } = resolved;
  const isUpdated = await dependencies.auctions.update(
    current,
    {
      ...contentChanges,
      providerId,
      packageNames,
      pointPackageComponents: terms.components,
      buyNowPriceTickCount:
        buyNowPrice === null ? null : toPriceTickCount(buyNowPrice, terms.packageTick),
    },
    now,
  );
  // 確認してから保存するまでに、ほかの変更か開始時刻の到来があれば、最初から判定し直す。
  if (!isUpdated) return updateAuction(dependencies, request);
  dependencies.waitUntil(dependencies.auctionRooms.notifyScheduled(auctionId));
  return { auctionId, version: current.version + 1 };
}

// --------------------------------------------------

/** 保存済みの計算条件を読む。 */
function readStoredTerms({
  providerId,
  packageNames,
  pointPackageComponents: components,
}: StoredAuction): ResolvedPointTerms {
  const packageTick = calculatePackageTick(components);
  return { providerId, packageNames, terms: { components, packageTick } };
}

/** 指定し直した名義とパッケージ・評価軸から、新しい計算条件を求める。 */
async function resolveSelection(
  dependencies: PointTermsDependencies,
  { userId, pointSelection }: { userId: string; pointSelection: PointSelection },
): Promise<{ resolved: ResolvedPointTerms | null; errors: InputViolation[] }> {
  const { hasTooManyItems, resolutions } = await resolvePointTerms(dependencies, {
    userId,
    selections: [pointSelection],
  });
  const { resolved, violations } = resolutions[0]!;
  return {
    resolved,
    errors: [
      ...(hasTooManyItems ? [{ code: "TOO_MANY_POINTS_ITEMS" as const }] : []),
      ...violations.map(toInputViolation),
    ],
  };
}

/** 変える項目と変えない項目を合わせて初めて分かる、期間と終了延長の誤りを返す。 */
function findCombinationViolations(
  content: ExtensionRule & { startsAt: Date; endsAt: Date },
): AuctionViolation[] {
  return [
    ...(content.startsAt < content.endsAt
      ? []
      : [{ path: ["startsAt"], code: "INVALID_PERIOD" as const }]),
    ...findMissingExtensionFields(content).map((field) => ({
      path: [field],
      code: "REQUIRED" as const,
    })),
  ];
}

function toInputViolation({ path, ...violation }: AuctionViolation): InputViolation {
  return { ...violation, field: path.join(".") };
}
