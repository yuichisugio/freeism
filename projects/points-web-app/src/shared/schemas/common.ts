import * as v from "valibot";

/**
 * 件数の上限を、要素を検証する前に検査する配列。
 * 上限を超えると要素を検証せず、上限の誤り1件だけを返す。
 * `message`には、上限の誤りの業務のコードを指定できる。
 */
export function boundedArray<TItem extends v.GenericSchema>(
  item: TItem,
  maxLength: number,
  message?: string,
) {
  // 件数だけを見る先の段も、`v.pipe()`で前の段の出力と繋げられるよう、入力の型は要素の配列とする。
  const lengthStage = v.array(v.unknown()) as v.GenericSchema<v.InferInput<TItem>[], unknown[]>;
  return v.pipe(lengthStage, v.maxLength(maxLength, message), v.array(item));
}

/**
 * IDの長さの上限。
 * 保存先が作るID（21〜32文字）を受け、多数のIDを1つの引数で渡す読み出しがD1の値の上限（2MB）に収まる長さとする。
 */
const ID_LENGTH_LIMIT = 64;

/**
 * 本文で対象を指すID。
 * 1〜64文字とする。
 */
export const idSchema = v.pipe(v.string(), v.nonEmpty(), v.maxLength(ID_LENGTH_LIMIT));
