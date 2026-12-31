/**
 * Qiitaの記事を、月と日の組を単位にして集める。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「Qiita」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Client } from "../common/client.ts";
import {
  daysBetween,
  lastFinishedMonth,
  monthsBetween,
  nextMonth,
  type Period,
  toUtc,
} from "../common/period.ts";
import {
  addUnits,
  checkFailures,
  printSummary,
  runUnits,
  type Status,
  type Unit,
  unreadUnits,
} from "../common/units.ts";
import { createQiitaApi, japaneseDate } from "./api.ts";
import { FIRST_MONTH } from "./source.ts";
import { saveItems } from "./store.ts";

/** 単位の保存の処理。 */
type Save = (fetchedAt: string) => Status;

/**
 * 月を読む単位の名前（{UTCの月}/{日本時間の日}）を返す。
 * UTCの1か月は、日本時間の1日から翌月1日までにまたがる。
 */
export function dayUnits(month: string): string[] {
  return daysBetween(`${month}-01`, `${nextMonth(month)}-01`).map((day) => `${month}/${day}`);
}

/**
 * 期間のうち、まだ終わっていない月と、refreshBeforeより前に読んだ月の記事を集める。
 * 全期間なら、検索から漏れた記事もサイトマップから見つけて集める。
 * 失敗した単位があれば、一覧を書いたエラーを投げる。
 */
export async function crawlQiita({
  db,
  client,
  period,
  refreshBefore = "",
  now = () => new Date(),
}: {
  db: DatabaseSync;
  client: Client;
  period: Period;
  /** この日時より前に読んだものを読み直す。 */
  refreshBefore?: string;
  now?: () => Date;
}): Promise<void> {
  const api = createQiitaApi(client);
  const { from, to } = period.all ? { from: FIRST_MONTH, to: lastFinishedMonth(now()) } : period;

  // --------------------------------------------------
  // 単位の読み方
  // --------------------------------------------------

  /** 1日を読み、UTCでその月に入る記事だけを保存する。 */
  async function readDay(name: string): Promise<Save> {
    const [month, day] = name.split("/") as [string, string];
    const items = await api.day(day);
    return (fetchedAt) => {
      const inMonth = items.filter((item) => toUtc(item.created_at).startsWith(month));
      saveItems(db, inMonth, fetchedAt);
      return "done";
    };
  }

  /**
   * サイトマップにあって、まだない記事を、1件ずつ読む単位に足す。
   * 終わっていない月の記事は、検索で一覧を読んで除く。
   */
  async function readSitemap(): Promise<Save> {
    const unfinished = new Set<string>();
    for (const day of daysBetween(`${nextMonth(to)}-01`, japaneseDate(now()))) {
      for (const { id } of await api.day(day)) unfinished.add(id);
    }
    const isSaved = db.prepare("SELECT 1 FROM articles WHERE id = ?");
    const missing: string[] = [];
    for await (const ids of api.sitemapIds()) {
      missing.push(...ids.filter((id) => !unfinished.has(id) && !isSaved.get(id)));
    }
    return () => {
      addUnits(db, "article", missing);
      return "done";
    };
  }

  /** 記事を1件読む。 */
  async function readItem(id: string): Promise<Save> {
    const item = await api.item(id);
    return (fetchedAt) => {
      if (!item) return "unavailable";
      saveItems(db, [item], fetchedAt);
      return "done";
    };
  }

  const readers: Record<string, (name: string) => Promise<Save>> = {
    day: readDay,
    sitemap: readSitemap,
    article: readItem,
  };

  // --------------------------------------------------
  // 手順
  // --------------------------------------------------

  /** 単位を読み、失敗したものがあればエラーを投げる。 */
  const run = async (label: string, unread: () => Unit[]) => {
    const failed = await runUnits(db, {
      label,
      unread,
      concurrency: 1,
      now,
      fetch: ({ kind, name }) => readers[kind]!(name),
      save: (_unit, save, fetchedAt) => save(fetchedAt),
    });
    checkFailures(failed);
  };

  const round = { startedAt: refreshBefore };

  // 1. 月ごとに、すべての日を読む。
  const names = new Set(monthsBetween(from, to).flatMap(dayUnits));
  addUnits(db, "day", names);
  // 前に全期間を途中で止めていても、指定した月だけを読む。
  await run("Qiitaの1日", () =>
    unreadUnits(db, ["day"], round).filter(({ name }) => names.has(name)),
  );

  // 2. 検索から漏れた記事を、サイトマップから見つけて読む。
  if (period.all) {
    addUnits(db, "sitemap", [to]);
    // 前の月までのサイトマップの単位は、読み直さない。
    await run("Qiitaの記事1件", () =>
      unreadUnits(db, ["sitemap", "article"], round).filter(
        ({ kind, name }) => kind === "article" || name === to,
      ),
    );
  }
  printSummary(db, "Qiita");
}
