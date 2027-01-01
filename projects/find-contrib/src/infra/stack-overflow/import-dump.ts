/**
 * Stack Overflowの公式のデータダンプから、回答の付いた質問とすべての回答を取り込む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得済みのデータの取り込み」
 * @see ./import-dump.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { CommandError } from "../common/command.ts";
import { transaction } from "../common/database.ts";
import { daysInMonths } from "../common/period.ts";
import { publicName } from "../common/public-name.ts";
import { addUnits, PROGRESS_INTERVAL_MS } from "../common/units.ts";
import { FIRST_MONTH } from "./source.ts";

/** 1つのトランザクションで保存する行の数。 */
const BATCH_SIZE = 10_000;

/** ダンプの中のファイルを、1行ずつ返す。 */
export type ReadLines = (name: string) => AsyncIterable<string>;

// --------------------------------------------------
// 行を読む
// --------------------------------------------------

/**
 * 文字のかたまりを、改行で分けて1行ずつ返す。
 * 本文には、行の区切りとして扱われることのある文字（U+2028）がそのまま入るため、「\n」だけで分ける。
 */
export async function* splitLines(chunks: AsyncIterable<string>): AsyncGenerator<string> {
  let rest = "";
  for await (const chunk of chunks) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop()!;
    yield* lines;
  }
  if (rest !== "") yield rest;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** XMLの文字の書き方を、元の文字に戻す。 */
const decode = (text: string) =>
  text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (written, hex, decimal, name) => {
    if (name) return ENTITIES[name] ?? written;
    return String.fromCodePoint(hex ? Number.parseInt(hex, 16) : Number(decimal));
  });

/**
 * 1行に書かれた項目の値を返す。
 * 値の中の「"」は別の書き方になっているため、本文の中身と間違えない。
 */
function attribute(row: string, name: string): string | undefined {
  const label = ` ${name}="`;
  const start = row.indexOf(label);
  if (start === -1) return undefined;
  const from = start + label.length;
  return decode(row.slice(from, row.indexOf('"', from)));
}

/**
 * 数の項目の値を返す。
 * なければnull。
 */
function numberIn(row: string, name: string): number | null {
  const value = attribute(row, name);
  return value === undefined ? null : Number(value);
}

/**
 * 投稿の日時を返す。
 * ダンプの日時はUTCだが、「Z」が付いていない。
 */
const createdAt = (row: string) => `${attribute(row, "CreationDate")!.slice(0, 19)}Z`;

/** ファイルの行のうち、1件ずつのデータの行を、まとめて返す。 */
async function* batches(lines: AsyncIterable<string>): AsyncGenerator<string[]> {
  let batch: string[] = [];
  for await (const line of lines) {
    if (!line.startsWith("  <row ")) continue;
    batch.push(line);
    if (batch.length < BATCH_SIZE) continue;
    yield batch;
    batch = [];
  }
  if (batch.length > 0) yield batch;
}

// --------------------------------------------------
// 保存する
// --------------------------------------------------

/** 投稿を1件保存する関数を返す。 */
function createSavePost(db: DatabaseSync, fetchedAt: string): (row: string) => void {
  const insertQuestion = db.prepare(
    "INSERT OR IGNORE INTO questions (id, owner_id, created_at) VALUES (?, ?, ?)",
  );
  const insertTag = db.prepare(
    "INSERT OR IGNORE INTO question_tags (question_id, tag) VALUES (?, ?)",
  );
  const insertAccepted = db.prepare("INSERT OR IGNORE INTO dump_accepted (id) VALUES (?)");
  const findName = db.prepare("SELECT name FROM dump_names WHERE id = ?");
  // ダンプより後に読んだ回答は、そのままにする。
  const insertAnswer = db.prepare(
    `INSERT INTO answers (id, question_id, user_id, user_name, score, accepted, created_at, fetched_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       question_id = excluded.question_id, user_id = excluded.user_id, user_name = excluded.user_name,
       score = excluded.score, fetched_at = excluded.fetched_at
     WHERE excluded.fetched_at > answers.fetched_at`,
  );

  return (row) => {
    const type = attribute(row, "PostTypeId");
    const id = numberIn(row, "Id")!;
    const userId = numberIn(row, "OwnerUserId");
    if (type === "1" && numberIn(row, "AnswerCount")) {
      insertQuestion.run(id, userId, createdAt(row));
      for (const tag of attribute(row, "Tags")!.split("|").filter(Boolean)) {
        insertTag.run(id, tag.toLowerCase());
      }
      const accepted = numberIn(row, "AcceptedAnswerId");
      if (accepted !== null) insertAccepted.run(accepted);
    }
    if (type === "2") {
      const name =
        (userId === null ? undefined : (findName.get(userId)?.name as string | undefined)) ??
        publicName(attribute(row, "OwnerDisplayName") ?? "");
      insertAnswer.run(
        id,
        numberIn(row, "ParentId"),
        userId,
        name,
        numberIn(row, "Score"),
        createdAt(row),
        fetchedAt,
      );
    }
  };
}

/**
 * ダンプの回答と、その質問を保存し、最後の投稿の前の日までを終わったものとして記録する。
 * 最後の日は、途中までのことがあるため、fetch.tsが読む。
 * 途中で止めたら、最初から読み直す。
 */
export async function importDump({
  db,
  readLines,
  fetchedAt,
}: {
  db: DatabaseSync;
  readLines: ReadLines;
  /** ダンプが公開された日時。 */
  fetchedAt: Date;
}): Promise<void> {
  const dumpedAt = fetchedAt.toISOString();
  db.exec(`
    CREATE TEMP TABLE dump_names (id INTEGER PRIMARY KEY, name TEXT NOT NULL) STRICT;
    CREATE TEMP TABLE dump_accepted (id INTEGER PRIMARY KEY) STRICT;
  `);

  // --------------------------------------------------
  // 名前と投稿
  // --------------------------------------------------

  const insertName = db.prepare("INSERT INTO dump_names (id, name) VALUES (?, ?)");
  for await (const batch of batches(readLines("Users.xml"))) {
    transaction(db, () => {
      for (const row of batch) {
        insertName.run(numberIn(row, "Id"), publicName(attribute(row, "DisplayName") ?? ""));
      }
    });
  }

  // 質問の番号の索引は、並びがばらばらの番号を1件ずつ足すと遅いため、最後に作る。
  const { sql: createIndex } = db
    .prepare("SELECT sql FROM sqlite_schema WHERE name = 'answers_question_id'")
    .get() as { sql: string };
  db.exec("DROP INDEX answers_question_id");

  const savePost = createSavePost(db, dumpedAt);
  let lastPostAt = "";
  let count = 0;
  let reportedAt = Date.now();
  for await (const batch of batches(readLines("Posts.xml"))) {
    transaction(db, () => batch.forEach(savePost));
    // 番号の最後の投稿が、いちばん新しいとは限らない。
    lastPostAt = batch.map(createdAt).reduce((a, b) => (a > b ? a : b), lastPostAt);
    count += batch.length;
    if (Date.now() - reportedAt < PROGRESS_INTERVAL_MS) continue;
    reportedAt = Date.now();
    console.log(`Stack Overflowの投稿: ${count}件読みました（${lastPostAt.slice(0, 7)}まで）`);
  }
  if (count === 0) throw new CommandError("Posts.xmlに、投稿が1件もありません。");

  // --------------------------------------------------
  // 採用された回答と、終わった日
  // --------------------------------------------------

  const lastDay = lastPostAt.slice(0, 10);
  addUnits(db, "day", daysInMonths(FIRST_MONTH, lastDay.slice(0, 7)));
  transaction(db, () => {
    // 採用された回答の番号は質問にあり、回答より後に出てくることがある。
    db.prepare(
      `UPDATE answers SET accepted = NOT accepted
       WHERE fetched_at = ? AND accepted <> (id IN (SELECT id FROM dump_accepted))`,
    ).run(dumpedAt);
    db.prepare(
      `UPDATE units SET status = 'done', fetched_at = $dumpedAt
       WHERE kind = 'day' AND name < $lastDay AND (fetched_at IS NULL OR fetched_at < $dumpedAt)`,
    ).run({ dumpedAt, lastDay });
    db.exec(createIndex);
  });
  db.exec("DROP TABLE dump_names; DROP TABLE dump_accepted");

  const { total } = db.prepare("SELECT COUNT(*) AS total FROM answers").get() as { total: number };
  console.log(
    `Stack Overflowのダンプを取り込みました。回答: ${total}件\n` +
      `${lastDay}から後は、取得で読んでください: node src/infra/stack-overflow/fetch.ts --from ${lastDay.slice(0, 7)} --to {最後の月}`,
  );
}
