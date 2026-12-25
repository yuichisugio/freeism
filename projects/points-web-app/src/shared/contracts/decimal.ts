import * as v from "valibot";

import { AMOUNT_TEXT_REGEX } from "../utils/amount-text";

/**
 * 応答の金額・最小単位・倍率・係数の十進数の文字列。
 * 出力は正規化し、指数表記を使わず、小数末尾の不要な0を除き、0は`"0"`とする。
 * OpenAPIの文書には`Decimal`として出し、書式を`pattern`、例を`examples`に示す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
export const decimalSchema = v.pipe(
  v.string(),
  v.regex(AMOUNT_TEXT_REGEX),
  v.metadata({
    ref: "Decimal",
    description:
      "Normalized decimal string of an amount, a minimum unit, a multiplier, or a coefficient. Up to 30 integer digits and 4 fraction digits, without exponents or trailing zeros in the fraction.",
    examples: ["1.25", "0", "-0.5", "1000"],
  }),
);
