import type BigNumber from "bignumber.js";
import { customType } from "drizzle-orm/sqlite-core";

import { formatAmount, isWithinAmountDigits, parseAmount } from "../../../domain/money/amount";
import { findAmountTextIssue } from "../../../../shared/utils/amount-text";

/**
 * 金額を正規化した十進数文字列で保存する`TEXT`の列。
 * 保存時は有限値で整数部30桁・小数部4桁に収まるかを確かめ、読み出し時は保存値の書式を確かめる。
 * 生の`sql`に直接書いた値と集計結果は変換されないため、値は列と比べる形で渡す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 * @see ./amount-column.worker.test.ts
 */
export const amount = customType<{ data: BigNumber; driverData: string }>({
  dataType() {
    return "text";
  },
  toDriver(value) {
    if (!isWithinAmountDigits(value)) {
      throw new RangeError(`Amount is out of range: ${value.toString()}`);
    }
    return formatAmount(value);
  },
  fromDriver(value) {
    if (findAmountTextIssue(value) !== null) {
      throw new RangeError(`Stored amount is malformed: ${value}`);
    }
    return parseAmount(value);
  },
});
