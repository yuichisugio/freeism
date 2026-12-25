import BigNumber from "bignumber.js";

import { isAmountWithinLimit } from "../../shared/utils/amount.ts";
import { toPriceTickCount } from "../../shared/utils/price.ts";
import {
  calculatePackageTick,
  expandToComponents,
  isBuyNowAllowed,
  type PointPackageComponent,
  type PointsItemSelection,
} from "./point-package-components.ts";

/**
 * 販売数量に、展開後の評価軸の数を掛けた値の上限。
 * 落札者が500人で、全員が全評価軸を支払う一括精算の本文を、Pointsの上限の1,048,576バイトに収める。
 * 落札者1人のトークンとDPoP proofを約1,350バイト、評価軸1件を最大105バイトとすると、約3,600件まで入る。
 * トークンが約1,570バイトに伸びても収まる値とし、stagingの測定で決め直す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#実環境での確認
 */
const MAX_QUANTITY_BY_COMPONENTS = 2_500;

/** 出品の入力の誤り。 */
export interface AuctionViolation {
  /** 誤りのある項目までの、項目名と配列の位置。 */
  path: readonly (string | number)[];
  code:
    | "REQUIRED"
    | "OUT_OF_RANGE"
    | "INVALID_AMOUNT"
    | "INVALID_PERIOD"
    | "PRICE_NOT_MULTIPLE_OF_TICK"
    | "BUY_NOW_NOT_ALLOWED"
    | "POINTS_ITEM_NOT_FOUND"
    | "POINTS_ITEM_INACTIVE"
    | "POINTS_PROVIDER_UNAVAILABLE"
    | "POINTS_LINK_REQUIRED";
  /** 即決価格の誤りに添える、求めた価格刻み。 */
  packageTick?: string;
}

/** 入札ポイントの計算条件。 */
export interface PointTerms {
  components: PointPackageComponent[];
  packageTick: BigNumber;
}

/**
 * 出品者が指定したパッケージと評価軸から、計算条件を求める。
 * 重みの合計か価格刻みが上限を超える場合は`null`を返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#設定項目
 */
export function calculatePointTerms(
  selections: readonly PointsItemSelection<PointPackageComponent>[],
): PointTerms | null {
  const components = expandToComponents(selections);
  if (!components) return null;
  const packageTick = calculatePackageTick(components);
  return isAmountWithinLimit(packageTick) ? { components, packageTick } : null;
}

/**
 * サーバーの時刻・計算条件・上限と照らした、出品の誤りをすべて返す。
 * 計算条件が求まっていない場合は`null`を渡し、計算条件によらない誤りだけを返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#設定項目
 */
export function findAuctionViolations(
  { quantity, endsAt, buyNowPrice }: { quantity: number; endsAt: Date; buyNowPrice: string | null },
  terms: PointTerms | null,
  now: Date,
): AuctionViolation[] {
  const violations: AuctionViolation[] = [];
  if (endsAt <= now) violations.push({ path: ["endsAt"], code: "OUT_OF_RANGE" });
  if (terms && quantity * terms.components.length > MAX_QUANTITY_BY_COMPONENTS) {
    violations.push({ path: ["quantity"], code: "OUT_OF_RANGE" });
  }
  if (buyNowPrice === null) return violations;

  const path = ["buyNowPrice"];
  if (!isAmountWithinLimit(new BigNumber(buyNowPrice).times(quantity))) {
    violations.push({ path, code: "INVALID_AMOUNT" });
  }
  if (terms && !isBuyNowAllowed(terms.components)) {
    violations.push({ path, code: "BUY_NOW_NOT_ALLOWED" });
  }
  if (terms && !toPriceTickCount(buyNowPrice, terms.packageTick)) {
    violations.push({
      path,
      code: "PRICE_NOT_MULTIPLE_OF_TICK",
      packageTick: terms.packageTick.toFixed(),
    });
  }
  return violations;
}
