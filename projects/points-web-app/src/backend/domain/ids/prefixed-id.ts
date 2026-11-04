/**
 * Points独自の内部IDに付ける、対象を示す接頭辞。
 * 評価軸・パッケージは接頭辞のない標準Nano ID、Better Authの標準モデルはライブラリの規則で発行する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#idと照合キー
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
type IdPrefix =
  | "req"
  | "idem"
  | "ledger"
  | "ecver"
  | "pkgver"
  | "pkgcmp"
  | "mesver"
  | "adver"
  | "acon"
  | "ann"
  | "ntf";

/**
 * 接頭辞とUUIDを組み合わせた内部IDを発行する。
 * 例えば`req`からは`req_550e8400-e29b-41d4-a716-446655440000`の形のIDを作る。
 */
export function createPrefixedId(prefix: IdPrefix): string {
  return `${prefix}_${crypto.randomUUID()}`;
}
