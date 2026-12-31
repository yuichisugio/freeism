/**
 * 記事のURLを50件ずつ送り、はてなブックマークの件数を保存する。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「サービスごとの取得」
 * @see ./count.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Client } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { transaction, upsert } from "../common/database.ts";
import type { TimeRange } from "../common/period.ts";

const ENDPOINT = "https://bookmark.hatenaapis.com/count/entries";
/** 1回に送れるURLの数の上限。 */
const BATCH_SIZE = 50;

/**
 * articleDatabaseの記事のうち、rangeに公開され、件数のないものを読む。
 * 読んだ記事の数を返す。
 */
export async function countBookmarks({
  db,
  articleDatabase,
  client,
  range,
  now = () => new Date(),
}: {
  db: DatabaseSync;
  /** articles表にurlとpublished_atを持つデータベースのパス。 */
  articleDatabase: string;
  client: Client;
  range: TimeRange;
  now?: () => Date;
}): Promise<number> {
  const urls = unreadUrls(db, articleDatabase, range);
  for (let start = 0; start < urls.length; start += BATCH_SIZE) {
    const batch = urls.slice(start, start + BATCH_SIZE);
    const counts = await fetchCounts(client, batch);
    const fetchedAt = now().toISOString();
    transaction(db, () => {
      for (const url of batch) {
        upsert(db, "bookmarks", { url, count: counts[url]!, fetched_at: fetchedAt });
      }
    });
  }
  return urls.length;
}

/** 件数のない記事のURLを、公開日の順に返す。 */
function unreadUrls(db: DatabaseSync, articleDatabase: string, range: TimeRange): string[] {
  db.prepare("ATTACH DATABASE ? AS source").run(articleDatabase);
  try {
    return db
      .prepare(
        `SELECT url FROM source.articles
         WHERE published_at >= ? AND published_at < ? AND url NOT IN (SELECT url FROM bookmarks)
         ORDER BY published_at`,
      )
      .all(range.since, range.until)
      .map((row) => row.url as string);
  } finally {
    db.exec("DETACH DATABASE source");
  }
}

/**
 * URLごとの件数を読む。
 * 応答にないURLは、件数が分からないためエラーにする。
 */
async function fetchCounts(client: Client, urls: string[]): Promise<Record<string, number>> {
  const query = new URLSearchParams(urls.map((url) => ["url", url]));
  // 404は記事がないことを表さないため、ほかの失敗と同じに扱う。
  const counts = (await client.json<Record<string, number>>(`${ENDPOINT}?${query}`, []))!;
  const missing = urls.find((url) => !Object.hasOwn(counts, url));
  if (missing) {
    throw new CommandError(`はてなブックマークの応答に、頼んだURLがありません: ${missing}`);
  }
  return counts;
}
