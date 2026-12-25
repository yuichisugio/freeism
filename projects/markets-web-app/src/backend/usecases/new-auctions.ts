import { nanoid } from "nanoid";

import { toPriceTickCount } from "../../shared/utils/price.ts";
import { type AuctionViolation, findAuctionViolations } from "../domain/auction-terms.ts";
import {
  type PointSelection,
  type PointTermsDependencies,
  type ResolvedPointTerms,
  resolvePointTerms,
} from "./point-terms.ts";
import type { AuctionContent, NewAuction } from "./ports/auction-repository.ts";
import { type InputViolation, UseCaseError } from "./use-case-error.ts";

/** 書式の検証と正規化を済ませた、出品1件の入力。 */
export interface AuctionInput
  extends
    PointSelection,
    Omit<
      AuctionContent,
      "providerId" | "packageNames" | "pointPackageComponents" | "buyNowPriceTickCount"
    > {
  /** 1個当たりの即決価格のポイント額。 */
  buyNowPrice: string | null;
}

/** 出品の入力を検証した結果。 */
type AuctionPreparation =
  | {
      outcome: "PREPARED";
      /** 入力の順の、保存できるオークション。 */
      auctions: NewAuction[];
    }
  | {
      outcome: "REJECTED";
      /** 要求全体で使う、名義とパッケージ・評価軸の組の数が上限を超えたか。 */
      hasTooManyPointsItems: boolean;
      /** 全件の誤り。`index`は、入力の何件目かを0から数えた値とする。 */
      violations: (AuctionViolation & { index: number })[];
    };

/**
 * 出品の入力をPointsの現在の情報と照らして検証し、保存できるオークションにする。
 * 1件でも誤りがあれば、全件の誤りを返す。
 * フォームとCSVのどちらの出品でも使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#設定項目の更新
 */
export async function prepareNewAuctions(
  dependencies: PointTermsDependencies,
  { sellerUserId, inputs }: { sellerUserId: string; inputs: readonly AuctionInput[] },
): Promise<AuctionPreparation> {
  const { hasTooManyItems, resolutions } = await resolvePointTerms(dependencies, {
    userId: sellerUserId,
    selections: inputs,
  });

  const now = new Date();
  const auctions: NewAuction[] = [];
  const violations: (AuctionViolation & { index: number })[] = [];
  inputs.forEach((input, index) => {
    const { resolved, violations: pointViolations } = resolutions[index]!;
    violations.push(
      ...[...pointViolations, ...findAuctionViolations(input, resolved?.terms ?? null, now)].map(
        (violation) => ({ ...violation, index }),
      ),
    );
    if (resolved) auctions.push(toNewAuction(sellerUserId, input, resolved));
  });
  return hasTooManyItems || violations.length > 0
    ? { outcome: "REJECTED", hasTooManyPointsItems: hasTooManyItems, violations }
    : { outcome: "PREPARED", auctions };
}

/**
 * フォームでの出品と編集の、入力の誤りを業務の失敗にする。
 * 名義を使えなければ、ほかの誤りより先に再認可を求める。
 */
export function createAuctionInputError(errors: InputViolation[]): UseCaseError {
  return errors.some(({ code }) => code === "POINTS_LINK_REQUIRED")
    ? new UseCaseError("POINTS_LINK_REQUIRED")
    : new UseCaseError("VALIDATION_FAILED", { errors });
}

// --------------------------------------------------

function toNewAuction(
  sellerUserId: string,
  input: AuctionInput,
  { providerId, packageNames, terms }: ResolvedPointTerms,
): NewAuction {
  return {
    id: nanoid(),
    sellerUserId,
    title: input.title,
    description: input.description,
    externalUrls: input.externalUrls,
    providerId,
    packageNames,
    pointPackageComponents: terms.components,
    quantity: input.quantity,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    buyNowPriceTickCount:
      input.buyNowPrice === null ? null : toPriceTickCount(input.buyNowPrice, terms.packageTick),
    extensionThresholdSeconds: input.extensionThresholdSeconds,
    extensionDurationSeconds: input.extensionDurationSeconds,
    maxExtensions: input.maxExtensions,
  };
}
