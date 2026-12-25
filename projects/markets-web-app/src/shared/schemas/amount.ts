import * as v from "valibot";

import { AMOUNT_PATTERN } from "../utils/amount.ts";

/** フォーム・CSV・APIで入力する、0以上の金額の十進数文字列。 */
export const amountSchema = v.pipe(
  v.string(),
  v.regex(AMOUNT_PATTERN),
  v.examples(["1234.5", "0.0001"]),
);

/** 価格が`packageTick`の何個分かを表す、非負整数の十進数文字列。 */
export const priceTickCountSchema = v.pipe(
  v.string(),
  v.regex(/^(?:0|[1-9][0-9]*)$/),
  v.examples(["15"]),
);
