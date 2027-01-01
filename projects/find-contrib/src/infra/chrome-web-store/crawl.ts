/**
 * Chromeウェブストアで公開中のアイテムを、1件ずつを単位にして集める。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「Chromeウェブストア」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Client } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { monthRange } from "../common/period.ts";
import {
  addUnits,
  checkFailures,
  finishRound,
  monthRound,
  printSummary,
  runUnits,
  startRound,
  type Status,
  type Unit,
  unreadNamed,
  unreadUnits,
} from "../common/units.ts";
import { createStoreApi } from "./api.ts";
import { deleteItem, saveItem } from "./store.ts";

/** 同時に読む単位の数。 */
const CONCURRENCY = 12;

/** 単位の保存の処理。 */
type Save = (fetchedAt: string) => Status;

/**
 * 公開中のアイテムを集める。
 * idsがあれば、そのアイテムだけを読み、全体の回には数えない。
 * idsがなくmonthsがあれば、データベースにある、その月に公開された拡張機能だけを読み直す。
 * 失敗した単位があれば、一覧を書いたエラーを投げる。
 */
export async function crawlChromeWebStore({
  db,
  client,
  ids,
  months,
  refreshBefore = "",
  now = () => new Date(),
}: {
  db: DatabaseSync;
  client: Client;
  ids?: string[];
  /** 数を読み直す月。両端を含む。 */
  months?: { from: string; to: string };
  /** この日時より前に読んだものを読み直す。 */
  refreshBefore?: string;
  now?: () => Date;
}): Promise<void> {
  const api = createStoreApi(client);

  // --------------------------------------------------
  // 単位の読み方
  // --------------------------------------------------

  /** サイトマップのファイルを、単位にする。 */
  async function readSitemap(): Promise<Save> {
    const files = await api.sitemapFiles();
    return () => {
      // 前の回にだけあったファイルは404になるため、残さない。
      db.exec("DELETE FROM units WHERE kind = 'sitemap_file'");
      addUnits(db, "sitemap_file", files);
      return "done";
    };
  }

  /** サイトマップの1ファイルにあるアイテムを、単位に足す。 */
  async function readSitemapFile(file: string): Promise<Save> {
    const items = await api.sitemapItems(file);
    return () => {
      const insert = db.prepare("INSERT OR REPLACE INTO sitemap_items (id, url) VALUES (?, ?)");
      for (const { id, url } of items) insert.run(id, url);
      addUnits(
        db,
        "item",
        items.map(({ id }) => id),
      );
      return "done";
    };
  }

  const findUrl = db.prepare("SELECT url FROM sitemap_items WHERE id = ?");
  /**
   * アイテムを1件読む。
   * サイトマップにないものも集めるため、関連アイテムを単位に足す。
   */
  async function readItem(id: string): Promise<Save> {
    const found = await api.item(id, findUrl.get(id)?.url as string | undefined);
    return (fetchedAt) => {
      if (!found) {
        // 読む国によって見られないだけのこともあるため、一部の読み直しでは、前の数を残す。
        if (!months) deleteItem(db, id);
        return "unavailable";
      }
      saveItem(db, found.item, fetchedAt);
      addUnits(db, "item", found.relatedIds);
      return "done";
    };
  }

  const readers: Record<string, (name: string) => Promise<Save>> = {
    sitemap: readSitemap,
    sitemap_file: readSitemapFile,
    item: readItem,
  };

  // --------------------------------------------------
  // 手順
  // --------------------------------------------------

  const failed: string[] = [];
  /** 単位を読み、失敗した単位を集める。 */
  const run = async (label: string, unread: () => Unit[]) => {
    const names = await runUnits(db, {
      label,
      unread,
      concurrency: CONCURRENCY,
      now,
      fetch: ({ kind, name }) => readers[kind]!(name),
      save: (_unit, save, fetchedAt) => save(fetchedAt),
    });
    failed.push(...names);
  };

  if (ids) {
    const unread = unreadNamed(db, "item", ids, monthRound(now(), refreshBefore));
    await run("Chromeウェブストアのアイテム", unread);
    checkFailures(failed);
  } else if (months) {
    const { since, until } = monthRange(months.from, months.to);
    const published = db
      .prepare(
        `SELECT id FROM items
         WHERE type = 'extension' AND published_at >= ? AND published_at < ? ORDER BY id`,
      )
      .all(since, until)
      .map((row) => row.id as string);
    if (published.length === 0) {
      throw new CommandError("この期間の拡張機能がありません。先に、--allで取得してください。");
    }
    const unread = unreadNamed(db, "item", published, { startedAt: refreshBefore });
    await run("Chromeウェブストアの拡張機能", unread);
    checkFailures(failed);
  } else {
    const round = startRound(db, now(), refreshBefore);
    addUnits(db, "sitemap", [""]);
    await run("Chromeウェブストアのサイトマップの目次", () => unreadUnits(db, ["sitemap"], round));
    await run("Chromeウェブストアのサイトマップ", () => unreadUnits(db, ["sitemap_file"], round));
    await run("Chromeウェブストアのアイテム", () => unreadUnits(db, ["item"], round));
    checkFailures(failed);
    finishRound(db, round, now());
  }
  printSummary(db, "Chromeウェブストア", { label: "公開中のアイテム", table: "items" });
}
