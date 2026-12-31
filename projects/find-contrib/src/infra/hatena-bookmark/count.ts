/**
 * 記事のURLを50件ずつ送り、はてなブックマークの件数を保存する。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「サービスごとの取得」
 * @see ./count.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { FetchError, type Client } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { transaction, upsert } from "../common/database.ts";
import type { TimeRange } from "../common/period.ts";
import { MAX_FAILURES_IN_ROW, PROGRESS_INTERVAL_MS } from "../common/units.ts";

const ENDPOINT = "https://bookmark.hatenaapis.com/count/entries";
/** 1回に送れるURLの数の上限。 */
const BATCH_SIZE = 50;

/**
 * articleDatabaseの記事のうち、rangeに公開され、件数がないか、refreshBeforeより前に読んだものを読む。
 * 50件の1回分が取得できなければ飛ばし、残りを読んでからエラーを投げる。
 * 5回分が続けて取得できなければ、その場で止める。
 * 読んだ記事の数を返す。
 */
export async function countBookmarks({
  db,
  articleDatabase,
  client,
  range,
  refreshBefore = "",
  now = () => new Date(),
}: {
  db: DatabaseSync;
  /** articles表にurlとpublished_atを持つデータベースのパス。 */
  articleDatabase: string;
  client: Client;
  range: TimeRange;
  /** この日時より前に読んだものを読み直す。 */
  refreshBefore?: string;
  now?: () => Date;
}): Promise<number> {
  const urls = unreadUrls(db, articleDatabase, range, refreshBefore);
  let readCount = 0;
  let failedCount = 0;
  let failuresInRow = 0;

  const progress = setInterval(() => {
    const remaining = urls.length - readCount - failedCount;
    console.log(`はてなブックマーク: ${readCount}件読みました（残り${remaining}件）`);
  }, PROGRESS_INTERVAL_MS);
  try {
    for (let start = 0; start < urls.length; start += BATCH_SIZE) {
      const batch = urls.slice(start, start + BATCH_SIZE);
      try {
        const counts = await fetchCounts(client, batch);
        const fetchedAt = now().toISOString();
        transaction(db, () => {
          for (const url of batch) {
            upsert(db, "bookmarks", { url, count: counts[url]!, fetched_at: fetchedAt });
          }
        });
        readCount += batch.length;
        failuresInRow = 0;
      } catch (error) {
        if (!(error instanceof FetchError)) throw error;
        failedCount += batch.length;
        // FetchErrorの文は50件分のURLを含んで長いため、原因だけを出す。
        const reason = (error.cause as Error).message;
        console.error(
          `はてなブックマーク: ${start + 1}〜${start + batch.length}件目（${batch[0]}から）を飛ばします: ${reason}`,
        );
        if (++failuresInRow >= MAX_FAILURES_IN_ROW) {
          throw new CommandError(
            `${MAX_FAILURES_IN_ROW}回分が続けて失敗したため、止めます: ${reason}`,
          );
        }
      }
    }
  } finally {
    clearInterval(progress);
  }
  if (failedCount > 0) {
    throw new CommandError(
      `${failedCount}件の記事の件数を読めませんでした。\n同じコマンドをもう一度動かすと、残りを読みます。`,
    );
  }
  return readCount;
}

/** 件数がないか、refreshBeforeより前に読んだ記事のURLを、公開日の順に返す。 */
function unreadUrls(
  db: DatabaseSync,
  articleDatabase: string,
  range: TimeRange,
  refreshBefore: string,
): string[] {
  db.prepare("ATTACH DATABASE ? AS source").run(articleDatabase);
  try {
    return db
      .prepare(
        `SELECT url FROM source.articles
         WHERE published_at >= ? AND published_at < ?
           AND url NOT IN (SELECT url FROM bookmarks WHERE fetched_at >= ?)
         ORDER BY published_at`,
      )
      .all(range.since, range.until, refreshBefore)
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
