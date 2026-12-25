import BigNumber from "bignumber.js";
import * as v from "valibot";

import type { AuctionDetail } from "../../../shared/contracts/auctions.ts";
import { amountSchema } from "../../../shared/schemas/amount.ts";
import { isAmountWithinLimit, normalizeAmount } from "../../../shared/utils/amount.ts";
import {
  allocateQuantities,
  calculateMinimumPriceTickCount,
} from "../../../shared/utils/bid-ranking.ts";
import { calculateTotalPrice, toPriceTickCount } from "../../../shared/utils/price.ts";
import type { Payment } from "./required-points.tsx";

/** 確認できる入札。価格と上限は、入札の単位の個数で持つ。 */
export interface BidInput {
  /** 省くと、自動入札が額を決める。 */
  priceTickCount: string | undefined;
  quantity: number;
  /** 省くと、設定済みの上限を変えない。 */
  autoBidMaxTickCount: string | undefined;
  pointsConnectionId: string;
}

/** 本人の現在の入札と、受理できる最低の額。 */
export function findStanding(auction: AuctionDetail, userId: string) {
  const { bidders, remainingQuantity } = auction;
  return {
    allocation: allocateQuantities(bidders, remainingQuantity).find(
      ({ bid }) => bid.userId === userId,
    ),
    minimumTickCount: calculateMinimumPriceTickCount({
      rankedBids: bidders,
      remainingQuantity,
      userId,
    }),
    limitTickCount: auction.viewer?.autoBidMaxTickCount ?? null,
  };
}

/** 入札で支払う可能性がある最大の額。上限を送らなければ、設定済みの上限も含める。 */
export function calculateMaximumPayment(
  { viewer }: Pick<AuctionDetail, "viewer">,
  { priceTickCount, autoBidMaxTickCount, quantity }: Omit<BidInput, "pointsConnectionId">,
): Payment {
  const limitTickCount = autoBidMaxTickCount ?? viewer?.autoBidMaxTickCount;
  return { priceTickCount: BigNumber.max(priceTickCount ?? 0, limitTickCount ?? 0), quantity };
}

/**
 * 入札の入力の検証。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#入札
 */
export function bidSchema(auction: AuctionDetail, userId: string) {
  const { packageTick, quantity: maximumQuantity } = auction;
  const { allocation, minimumTickCount } = findStanding(auction, userId);
  /** 0以上の額を、単位の個数にする。 */
  const priceSchema = v.pipe(
    amountSchema,
    v.check((price) => toPriceTickCount(price, packageTick) !== null, "PRICE_NOT_MULTIPLE_OF_TICK"),
    v.transform((price) => normalizeAmount(toPriceTickCount(price, packageTick)!)),
    v.check((count) => minimumTickCount.lte(count), "OUT_OF_RANGE"),
  );
  const omittedSchema = v.pipe(
    v.literal(""),
    v.transform((): undefined => undefined),
  );
  const tickCountSchema = v.lazy<v.GenericSchema<string, string | undefined>>((price) =>
    price === "" ? omittedSchema : priceSchema,
  );
  return v.pipe(
    v.object({
      priceTickCount: tickCountSchema,
      quantity: v.pipe(
        v.string(),
        v.digits(),
        v.transform(Number),
        v.minValue(allocation?.bid.quantity ?? 1),
        v.maxValue(maximumQuantity),
      ),
      autoBidMaxTickCount: tickCountSchema,
      pointsConnectionId: v.pipe(v.string(), v.nonEmpty()),
    }),
    v.forward(
      v.partialCheck(
        [["priceTickCount"], ["autoBidMaxTickCount"]],
        ({ priceTickCount, autoBidMaxTickCount }) =>
          priceTickCount !== undefined || autoBidMaxTickCount !== undefined,
        "REQUIRED",
      ),
      ["priceTickCount"],
    ),
    v.forward(
      v.partialCheck(
        [["priceTickCount"], ["autoBidMaxTickCount"]],
        ({ priceTickCount, autoBidMaxTickCount }) =>
          autoBidMaxTickCount === undefined ||
          new BigNumber(autoBidMaxTickCount).gte(priceTickCount ?? 0),
        "OUT_OF_RANGE",
      ),
      ["autoBidMaxTickCount"],
    ),
    v.forward(
      v.partialCheck(
        [["priceTickCount"], ["autoBidMaxTickCount"], ["quantity"]],
        (bid) =>
          isAmountWithinLimit(
            calculateTotalPrice({ ...calculateMaximumPayment(auction, bid), packageTick }),
          ),
        "OUT_OF_RANGE",
      ),
      ["quantity"],
    ),
  );
}
