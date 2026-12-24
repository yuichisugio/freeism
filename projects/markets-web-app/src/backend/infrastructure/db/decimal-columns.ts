import BigNumber from "bignumber.js";
import { customType } from "drizzle-orm/sqlite-core";

import { AMOUNT_PATTERN, normalizeAmount } from "../../../shared/utils/amount.ts";

/** 非負整数の十進数の書式。 */
const TICK_COUNT_PATTERN = /^(?:0|[1-9][0-9]*)$/;

/**
 * 十進数を、`pattern`に合う文字列で保存する`TEXT`の列を作る。
 * 生の`sql`に直接書いた値と集計結果は変換されないため、値は列と比べる形で渡す。
 */
function defineDecimalColumn(pattern: RegExp) {
  return customType<{ data: BigNumber; driverData: string }>({
    dataType: () => "text",
    toDriver: (value) => {
      const text = normalizeAmount(value);
      if (!pattern.test(text)) throw new RangeError(`Decimal is out of range: ${text}`);
      return text;
    },
    fromDriver: (value) => new BigNumber(value),
  });
}

/**
 * 0以上の金額の列。
 * 整数部は30桁、小数部は4桁までとする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
export const amount = defineDecimalColumn(AMOUNT_PATTERN);

/**
 * 価格が`packageTick`の何個分かを表す、非負整数の列。
 * 価格刻みが1より小さいと金額の桁数を超えるため、桁数を制限しない。
 */
export const tickCount = defineDecimalColumn(TICK_COUNT_PATTERN);
