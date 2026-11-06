/**
 * JSONエクスポートの形式のバージョン。
 * 設定の復元は、このバージョンのファイルだけを受け付ける。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1medata-export
 */
export const DATA_EXPORT_FORMAT_VERSION = 1;

/**
 * JSONエクスポートの整形後のUTF-8の最大バイト数（5MiB）。
 * 設定の復元で選べるファイルと、受け付ける本文の上限と同じにする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 */
export const DATA_EXPORT_BYTE_LIMIT = 5_242_880;
