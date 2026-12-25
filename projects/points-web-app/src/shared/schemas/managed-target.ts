import * as v from "valibot";

import { boundedArray } from "./common";

/**
 * 評価軸・パッケージの名前・説明・関連URLの入力の形と制約。
 * サーバーの検証と画面のフォームで共通に使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 */

// --------------------------------------------------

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
 * パッケージの直接の構成要素の最大件数。
 * 子パッケージまで展開して辿る構成行も、同じ件数を上限とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 */
export const POINT_PACKAGE_COMPONENT_LIMIT = 1_000;
