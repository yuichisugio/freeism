import { parseSearchWith } from "@tanstack/react-router";
import * as v from "valibot";

/**
 * URLの検索パラメータの読み書き。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 */

/** 同じ名前の値は配列、書き戻して同じ文字列になる数値と真偽値は、その型で読む。 */
export const parseSearch = parseSearchWith((value) => value);

/** 配列を、同じ名前で並べて書く。 */
export function stringifySearch(search: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(search)) {
    // 検索パラメータの値は、文字列・数値・真偽値と、その配列に限る。
    for (const item of [value].flat() as (string | number | boolean | undefined)[]) {
      if (item !== undefined) params.append(name, String(item));
    }
  }
  const text = params.toString();
  return text && `?${text}`;
}

// --------------------------------------------------
// 経路の`validateSearch`で使う項目
// --------------------------------------------------

/** 1つの文字列。数値や真偽値に見える値も、文字列で受け取る。 */
export const searchText = v.optional(
  v.pipe(v.union([v.string(), v.number(), v.boolean()]), v.transform(String)),
);

/** 1ページ目を省く、ページの番号。使えない値は、指定がないものとする。 */
export const searchPage = v.optional(
  v.fallback(v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))), undefined),
);

/** 選択肢の1つ。使えない値は、指定がないものとする。 */
export function searchChoice<const Item extends v.GenericSchema>(item: Item) {
  return v.optional(v.fallback(v.optional(item), undefined));
}

/** 複数を選べる値。1つだけのときも配列で受け取り、使えない値があれば、指定がないものとする。 */
export function searchList<const Item extends v.GenericSchema>(item: Item) {
  return v.optional(
    v.fallback(
      v.optional(
        v.union([
          v.array(item),
          v.pipe(
            item,
            v.transform((value) => [value]),
          ),
        ]),
      ),
      undefined,
    ),
  );
}
