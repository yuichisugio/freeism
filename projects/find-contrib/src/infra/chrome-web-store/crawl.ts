/**
 * Chromeウェブストアで公開中のアイテムを、1件ずつを単位にして集める。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「Chromeウェブストア」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Client } from "../common/client.ts";
import {
  addUnits,
  checkFailures,
  finishRound,
  printSummary,
  runUnits,
  startRound,
  type Status,
  type Unit,
  unreadUnits,
} from "../common/units.ts";
import { createStoreApi } from "./api.ts";
import { saveItem } from "./store.ts";

/** 同時に読む単位の数。 */
const CONCURRENCY = 12;

/** 単位の保存の処理。 */
type Save = (fetchedAt: string) => Status;

/**
 * 公開中のアイテムを集める。
 * idsがあれば、そのアイテムだけを読み、全体の回には数えない。
 * 失敗した単位があれば、一覧を書いたエラーを投げる。
 */
export async function crawlChromeWebStore({
  db,
  client,
  ids,
  now = () => new Date(),
}: {
  db: DatabaseSync;
  client: Client;
  ids?: string[];
  now?: () => Date;
}): Promise<void> {
  const api = createStoreApi(client);

  // --------------------------------------------------
  // 単位の読み方
  // --------------------------------------------------

  /** サイトマップにあるアイテムを、単位に足す。 */
  async function readSitemap(): Promise<Save> {
    const items = await api.sitemap();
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
  const deleteItem = db.prepare("DELETE FROM items WHERE id = ?");
  /**
   * アイテムを1件読む。
   * サイトマップにないものも集めるため、関連アイテムを単位に足す。
   */
  async function readItem(id: string): Promise<Save> {
    const found = await api.item(id, findUrl.get(id)?.url as string | undefined);
    return (fetchedAt) => {
      if (!found) {
        // 前に読んだあとで削除されたものを、順位に残さない。
        deleteItem.run(id);
        return "unavailable";
      }
      saveItem(db, found.item, fetchedAt);
      addUnits(db, "item", found.relatedIds);
      return "done";
    };
  }

  const readers: Record<string, (name: string) => Promise<Save>> = {
    sitemap: readSitemap,
    item: readItem,
  };

  // --------------------------------------------------
  // 手順
  // --------------------------------------------------

  /** 単位を読み、失敗したものがあればエラーを投げる。 */
  const run = async (unread: () => Unit[]) => {
    const failed = await runUnits(db, {
      label: "Chromeウェブストア",
      unread,
      concurrency: CONCURRENCY,
      now,
      fetch: ({ kind, name }) => readers[kind]!(name),
      save: (_unit, save, fetchedAt) => save(fetchedAt),
    });
    checkFailures(failed);
  };

  if (ids) {
    addUnits(db, "item", ids);
    const targets = new Set(ids);
    // 先月までの評価に使えるように、今月に読んでいないものを読む。
    const startedAt = `${now().toISOString().slice(0, 7)}-01T00:00:00.000Z`;
    await run(() =>
      unreadUnits(db, ["item"], { startedAt }).filter(({ name }) => targets.has(name)),
    );
  } else {
    const round = startRound(db, now());
    addUnits(db, "sitemap", [""]);
    await run(() => unreadUnits(db, ["sitemap", "item"], round));
    finishRound(db, round, now());
  }
  printSummary(db, "Chromeウェブストア", { label: "公開中のアイテム", table: "items" });
}
