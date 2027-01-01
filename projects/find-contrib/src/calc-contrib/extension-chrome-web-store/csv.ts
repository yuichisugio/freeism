/**
 * 拡張機能の順位のCSVを作る。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「出力」
 * @see ./csv.test.ts
 */
import { textField } from "../../infra/common/csv.ts";
import { rank } from "../common/ranking.ts";
import type { ExtensionContribution } from "./evaluate.ts";

const HEADER = "rank,name,points,users,rating_average,rating_count,author,url";

/**
 * 拡張機能を1行ずつ、点の高い順に並べる。
 * 名前がなければ、IDを名前にする。
 */
export function extensionsCsv(contributions: ExtensionContribution[]): string {
  const extensionOf = new Map(contributions.map((extension) => [extension.url, extension]));
  const ranked = rank(contributions, ({ url }) => {
    const { name } = extensionOf.get(url)!;
    return { key: url, name: name || url.split("/").at(-1)!, url };
  });
  const rows = ranked.map((extension) => {
    const { count, ratingAverage, ratingCount, user, userId } = extensionOf.get(extension.url)!;
    return [
      extension.rank,
      textField(extension.name),
      extension.points.toFixed(1),
      count,
      ratingAverage?.toFixed(2) ?? "",
      ratingCount,
      textField(user || userId!),
      extension.url,
    ].join(",");
  });
  return [HEADER, ...rows].map((row) => `${row}\n`).join("");
}
