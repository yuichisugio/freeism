import * as v from "valibot";

/** 入力項目がない要求の本文`{}`。 */
export const emptyRequestSchema = v.object({});

/**
 * ページに分ける一覧の要求の本文。
 * 検索条件を加える操作は、`entries`を展開して使う。
 */
export const pageRequestSchema = v.object({
  page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
});

/** 件数の上限を先に検査する配列で、OpenAPIの文書へ出す入力の定義を渡すメタデータの名前。 */
export const DOCUMENTED_INPUT = "documentedInput";

/**
 * 件数を検査してから、各要素を検査する配列の定義を作る。
 * 上限を超えた要求で、全要素の検査と入力エラーの組み立てをしないためである。
 */
export function boundedArray<const Item extends v.GenericSchema>(
  item: Item,
  { minLength = 0, maxLength }: { minLength?: number; maxLength: number },
) {
  const items = v.array(item);
  return v.pipe(
    v.array(v.unknown()),
    v.minLength(minLength),
    v.maxLength(maxLength),
    v.metadata({
      [DOCUMENTED_INPUT]: v.pipe(items, v.minLength(minLength), v.maxLength(maxLength)),
    }),
    items,
  );
}
