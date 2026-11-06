import * as v from "valibot";

import { findAmountTextIssue } from "../../shared/utils/amount-text";
import { parseAmount } from "../domain/money/amount";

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

/**
 * HTTPSのURLか。
 * `v.url()`の失敗の後にも呼ばれるため、URLとして読めない文字列は例外を投げずに`false`とする。
 */
export function isHttpsUrl(text: string): boolean {
  return URL.parse(text)?.protocol === "https:";
}

/**
 * 関連URLの1件。
 * 2,048文字以下のHTTPSのURLとする。
 */
export const httpsUrlSchema = v.pipe(v.string(), v.maxLength(2_048), v.url(), v.check(isHttpsUrl));

/**
 * 評価軸・パッケージの関連URLの件数の上限。
 */
export const RELATED_URL_LIMIT = 20;

/**
 * 評価軸・パッケージの関連URL。
 * 0〜20件の、2,048文字以下のHTTPSのURLとする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 */
export const relatedUrlSchema = boundedArray(httpsUrlSchema, RELATED_URL_LIMIT);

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
 * 評価軸の名前。
 * NFCへ正規化してから、Unicodeのコードポイント数で1〜30文字を検査する。
 */
export const evaluationCriterionNameSchema = v.pipe(
  v.string(),
  v.normalize("NFC"),
  v.nonEmpty(),
  v.maxCodePoints(30),
);

/**
 * 評価軸の説明。
 * 前後の空白は除かずにNFCへ正規化し、1〜200文字を検査する。
 */
export const evaluationCriterionDescriptionSchema = v.pipe(
  v.string(),
  v.normalize("NFC"),
  v.nonEmpty(),
  v.maxCodePoints(200),
);

/**
 * パッケージの名前。
 * NFCへ正規化してから、Unicodeのコードポイント数で1〜30文字を検査する。
 */
export const pointPackageNameSchema = v.pipe(
  v.string(),
  v.normalize("NFC"),
  v.nonEmpty(),
  v.maxCodePoints(30),
);

/**
 * パッケージの説明の文字列。
 * NFCへ正規化してから、0〜500文字かつUTF-8で2,000バイト以下を検査する。
 */
export const pointPackageDescriptionTextSchema = v.pipe(
  v.string(),
  v.normalize("NFC"),
  v.maxCodePoints(500),
  v.maxBytes(2_000),
);

/**
 * 金額の文字列。
 * 書式と桁数（小数4桁まで）を検査してから十進数へ変える。
 * 符号の条件は、使う側で足す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
export const amountSchema = v.pipe(
  v.string(),
  v.check((text) => findAmountTextIssue(text) === null),
  v.transform(parseAmount),
);

/**
 * 正の金額の文字列。
 */
export const positiveAmountSchema = v.pipe(
  amountSchema,
  v.check((amount) => amount.isGreaterThan(0)),
);

/**
 * 評価対象月。
 * UTCの年月を表す`YYYY-MM`とする。
 */
export const evaluationMonthSchema = v.pipe(v.string(), v.regex(/^\d{4}-(?:0[1-9]|1[0-2])$/));
