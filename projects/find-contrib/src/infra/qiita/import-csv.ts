/**
 * 引き継ぎ資料の記事と執筆者のCSVを、そろっている月だけ取り込む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「クラウド環境での全件取得」
 * @see ./import-csv.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Client } from "../common/client.ts";
import { readCsv } from "../common/csv.ts";
import { transaction, upsert } from "../common/database.ts";
import { formatMonths, monthsBetween, nextMonth, toUtc } from "../common/period.ts";
import { finishedMonths } from "../common/units.ts";
import { createQiitaApi, daysBetween, japaneseDate, type QiitaItem } from "./api.ts";
import { dayUnits } from "./crawl.ts";
import { FIRST_MONTH } from "./source.ts";
import { saveItems } from "./store.ts";

/** 検索の件数より少なくてもよい割合。 */
const MISSING_TOLERANCE = 0.01;
/** 1つのトランザクションで保存する記事の数。 */
const BATCH_SIZE = 1000;

/** CSVの1行。 */
type Row = Record<string, string>;

/** 記事が、UTCで公開された月を返す。 */
const monthOf = (article: Row) => toUtc(article.created_at!).slice(0, 7);

/** 記事と執筆者の行を、APIの応答と同じ形にする。 */
function toItem(article: Row, author: Row): QiitaItem {
  return {
    id: article.article_id!,
    url: article.url!,
    title: article.title!,
    created_at: article.created_at!,
    updated_at: article.updated_at!,
    likes_count: Number(article.likes_count),
    stocks_count: Number(article.stocks_count),
    comments_count: Number(article.comments_count),
    slide: article.slide === "1",
    organization_url_name: article.organization || null,
    tags: article
      .tags!.split("|")
      .filter(Boolean)
      .map((name) => ({ name })),
    user: {
      id: article.username!,
      permanent_id: Number(author.permanent_id),
      github_login_name: author.github_login_name!,
    },
  };
}

/**
 * CSVのうち、そろっている月の記事を保存し、その月を終わったものとして記録する。
 * 飛ばした月と、その理由を表示する。
 */
export async function importQiita({
  db,
  client,
  articles,
  authors,
  fetchedAt,
}: {
  db: DatabaseSync;
  client: Client;
  /** 記事のCSVのパス。 */
  articles: string;
  /** 執筆者のCSVのパス。 */
  authors: string;
  /** CSVの中身を取得した日時。 */
  fetchedAt: Date;
}): Promise<void> {
  const authorOf = new Map<string, Row>();
  for await (const author of readCsv(authors)) authorOf.set(author.username!, author);

  // --------------------------------------------------
  // 月ごとの状態
  // --------------------------------------------------

  /** 日本時間の日ごとの記事の数。 */
  const countOf = new Map<string, number>();
  /** プロフィールを読んでいない執筆者の記事がある月。 */
  const unprofiled = new Set<string>();
  let lastMonth = "";
  for await (const article of readCsv(articles)) {
    const day = japaneseDate(new Date(article.created_at!));
    countOf.set(day, (countOf.get(day) ?? 0) + 1);
    const month = monthOf(article);
    if (month > lastMonth) lastMonth = month;
    if (authorOf.get(article.username!)?.profile_fetched !== "1") unprofiled.add(month);
  }

  const alreadyFinished = new Set(finishedMonths(db));
  /** CSVの中身を取得した月。この月から後は、まだ終わっていなかった。 */
  const fetchedMonth = fetchedAt.toISOString().slice(0, 7);
  const csvMonths = monthsBetween(FIRST_MONTH, lastMonth);
  const months = csvMonths.filter((month) => month < fetchedMonth);
  const candidates = months.filter(
    (month) => !alreadyFinished.has(month) && !unprofiled.has(month),
  );

  /** CSVの件数が、検索の件数に足りているかを返す。 */
  const api = createQiitaApi(client);
  async function isComplete(month: string) {
    // UTCの1か月は、日本時間の1日から翌月1日までにまたがる。
    const [from, to] = [`${month}-01`, `${nextMonth(month)}-01`];
    const total = await api.count(from, to);
    const saved = daysBetween(from, to).reduce((sum, day) => sum + (countOf.get(day) ?? 0), 0);
    return total - saved <= total * MISSING_TOLERANCE;
  }

  if (candidates.length > 0) console.log(`${candidates.length}か月の件数を、検索で確かめます。`);
  const complete = new Set<string>();
  for (const month of candidates) if (await isComplete(month)) complete.add(month);

  // --------------------------------------------------
  // 保存
  // --------------------------------------------------

  const time = fetchedAt.toISOString();
  let batch: QiitaItem[] = [];
  let savedCount = 0;
  /** たまった記事を保存する。 */
  const flush = () => {
    transaction(db, () => saveItems(db, batch, time));
    savedCount += batch.length;
    batch = [];
  };
  for await (const article of readCsv(articles)) {
    if (!complete.has(monthOf(article))) continue;
    batch.push(toItem(article, authorOf.get(article.username!)!));
    if (batch.length === BATCH_SIZE) flush();
  }
  flush();
  // 途中で止まった月を終わったことにしないように、記事をすべて保存してから記録する。
  transaction(db, () => {
    for (const name of [...complete].flatMap(dayUnits)) {
      upsert(db, "units", { kind: "day", name, status: "done", fetched_at: time });
    }
  });

  // --------------------------------------------------
  // 結果の表示
  // --------------------------------------------------

  const imported = complete.size > 0 ? `月: ${formatMonths([...complete])}` : "";
  console.log(`${savedCount}件の記事を取り込みました。${imported}`);
  const skipped: [string, string[]][] = [
    ["すでに終わっている", months.filter((month) => alreadyFinished.has(month))],
    [
      "プロフィールを読んでいない執筆者がいる",
      months.filter((month) => !alreadyFinished.has(month) && unprofiled.has(month)),
    ],
    ["CSVの記事が足りない", candidates.filter((month) => !complete.has(month))],
    ["取得した日時に終わっていなかった", csvMonths.filter((month) => month >= fetchedMonth)],
  ];
  for (const [reason, names] of skipped) {
    if (names.length > 0) console.log(`${reason}ため、飛ばした月: ${formatMonths(names)}`);
  }
}
