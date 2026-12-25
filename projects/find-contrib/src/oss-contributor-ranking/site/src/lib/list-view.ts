/**
 * 計算方法のページの、除外などの一覧の示し方。
 * @see ./list-view.test.ts
 */
import { formatCount, formatPercent } from "./format.ts";

/** 画面に出す、一覧の先頭の件数。 */
export const LIST_ROW_COUNT = 100;

/** lists.jsonの、どれかの一覧の1件。 */
export type ListRow = Record<string, string | number | null>;

/** JSONの値を、画面の言語の文にするための対応。 */
export type ListSettings = {
  language: Record<string, string>;
  reason: Record<string, string>;
  byOverride: string;
};

/** 表の1つの欄の文を作る。 */
export function listCell(column: string, row: ListRow, settings: ListSettings): string {
  // GitHubに対応付けられなかったものは、パッケージ名をnameに持つ。
  const value = column === "package" ? (row.package ?? row.name ?? null) : row[column]!;

  if (column === "language") return settings.language[value!]!;
  if (column === "reason") return settings.reason[value!]!;
  if (column === "containment") return value === null ? settings.byOverride : formatPercent(Number(value));
  if (typeof value === "number") return formatCount(value);
  return value ?? "–";
}
