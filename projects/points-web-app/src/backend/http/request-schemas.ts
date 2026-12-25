import * as v from "valibot";

import { amountTextSchema, positiveAmountTextSchema } from "../../shared/schemas/common";
import { parseAmount } from "../domain/money/amount";

/**
 * 更新・削除で照らす`version`の文字列。
 * 1以上の安全整数を表す十進数とし、数へ変える。
 */
export const versionTextSchema = v.pipe(
  v.string(),
  v.regex(/^[1-9]\d*$/),
  v.transform(Number),
  v.safeInteger(),
);

/**
 * 完全削除が受け付けるクエリ。
 */
export const deleteQuerySchema = v.object({ expectedVersion: versionTextSchema });

/**
 * 金額の文字列。
 * 書式と桁数（小数4桁まで）を共通の定義で検査してから十進数へ変える。
 * 符号の条件は、使う側で足す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
export const amountSchema = v.pipe(amountTextSchema, v.transform(parseAmount));

/**
 * 正の金額の文字列。
 * 正の条件も共通の定義で検査してから十進数へ変える。
 */
export const positiveAmountSchema = v.pipe(positiveAmountTextSchema, v.transform(parseAmount));

/**
 * 評価対象月。
 * UTCの年月を表す`YYYY-MM`とする。
 */
export const evaluationMonthSchema = v.pipe(v.string(), v.regex(/^\d{4}-(?:0[1-9]|1[0-2])$/));
