/**
 * distribution.csvを作る。
 *
 * @see ../../docs/specification/v0.3/main.ja.md 「ライブラリの点」
 * @see ./csv.test.ts
 */
import { textField } from "../calc-contrib/common/csv.ts";
import type { Row } from "./distribute.ts";

/**
 * 本体と依存先を、1行ずつのCSVにする。
 * 点は、小数第1位まで表示する。
 */
export function distributionCsv(rows: Row[]): string {
  const lines = rows.map(({ rank, name, points, weight, manifests, url }) =>
    [rank, textField(name), points.toFixed(1), weight, manifests, url].join(","),
  );
  return ["rank,name,points,weight,manifests,url", ...lines, ""].join("\n");
}
