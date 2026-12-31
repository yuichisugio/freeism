/**
 * chrome-web-store.dbを読んで、Chrome拡張機能の点を付ける。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「計算式」「出力」
 * @see ./evaluate.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { itemUrl } from "../../infra/chrome-web-store/api.ts";
import { fetchCommand, targetCoverage } from "../../infra/chrome-web-store/source.ts";
import { readDatabase } from "../../infra/common/database.ts";
import {
  formatPeriod,
  type Period,
  resolveRange,
  type TimeRange,
} from "../../infra/common/period.ts";
import type { Target } from "../../infra/common/target.ts";
import { roundCoverage } from "../../infra/common/units.ts";
import type { Contribution } from "../common/contribution.ts";
import { degree } from "../common/score.ts";
import config from "./config.json" with { type: "json" };

/**
 * 拡張機能1件の貢献。
 * userは作者で、countは利用者数。
 */
export type ExtensionContribution = Contribution & {
  name: string;
  ratingAverage: number | null;
  ratingCount: number;
};

/**
 * 星の平均を、0から1の割合にする。
 * 評価が少ないうちは、決めた星の数に近い値にする。
 */
function ratingRatio(average: number, count: number): number {
  const { rating, ratingCount } = config.extension;
  return (average * count + rating * ratingCount) / (count + ratingCount) / 5;
}

/** 期間に公開された拡張機能を、公開した順に読む。 */
function* readExtensions(
  db: DatabaseSync,
  { range, target }: { range: TimeRange; target: Target | null },
): Generator<ExtensionContribution> {
  const { max, half } = config.extension;
  const rows = db
    .prepare(
      `SELECT * FROM (
         SELECT *, FIRST_VALUE(id) OVER (
           PARTITION BY publisher_id ORDER BY published_at, id
         ) AS first_id
         FROM items WHERE type = 'extension'
       )
       WHERE published_at >= ? AND published_at < ?
         ${target ? "AND id IN (SELECT value FROM json_each(?))" : ""}
       ORDER BY published_at, id`,
    )
    .iterate(
      range.since,
      range.until,
      ...(target ? [JSON.stringify(target.chromeExtensions)] : []),
    );

  for (const row of rows) {
    const users = (row.users as number | null) ?? 0;
    const ratingAverage = row.rating_average as number | null;
    const ratingCount = (row.rating_count as number | null) ?? 0;
    const extensionDegree = degree(users, half) * ratingRatio(ratingAverage ?? 0, ratingCount);
    yield {
      kind: "extension",
      service: "chrome-web-store",
      target: target?.name ?? null,
      user: row.publisher_name as string,
      userId: row.publisher_id as string,
      // 作者のページがないため、最初に公開した拡張機能のページにする。
      userUrl: itemUrl(row.first_id as string),
      github: null,
      url: itemUrl(row.id as string),
      date: row.published_at as string,
      count: users,
      max,
      degree: extensionDegree,
      points: max * extensionDegree,
      name: row.name as string,
      ratingAverage,
      ratingCount,
    };
  }
}

/**
 * 公開中の拡張機能ではないIDがあれば、表示する。
 * 削除されたものもあるため、止めない。
 */
function warnMissingExtensions(db: DatabaseSync, ids: string[]): void {
  const missing = db
    .prepare(
      `SELECT value FROM json_each(?)
       WHERE value NOT IN (SELECT id FROM items WHERE type = 'extension')`,
    )
    .all(JSON.stringify(ids))
    .map((row) => row.value as string);
  if (missing.length === 0) return;
  console.log(`chromeExtensionsに、公開中の拡張機能ではないIDがあります: ${missing.join("、")}`);
}

/**
 * 期間に公開された拡張機能の貢献と、表示する期間を返す。
 * データが足りなければ、足りないものと取得のコマンドを表示するエラーを投げる。
 */
export function evaluateExtensions({
  database,
  period,
  target,
}: {
  database: string;
  period: Period;
  target: Target | null;
}): { contributions: ExtensionContribution[]; label: string } {
  const ids = target?.chromeExtensions;
  if (ids?.length === 0) {
    console.log("対象のファイルのchromeExtensionsが空のため、0件になります。");
    return {
      contributions: [],
      label: period.all ? "全期間" : formatPeriod(period.from, period.to),
    };
  }

  const command = fetchCommand(target !== null);
  const db = readDatabase(database, command);
  try {
    const coverage = ids ? targetCoverage(db, ids) : roundCoverage(db);
    const { range, label } = resolveRange(period, coverage, command);
    if (ids) warnMissingExtensions(db, ids);
    return { contributions: [...readExtensions(db, { range, target })], label };
  } finally {
    db.close();
  }
}
