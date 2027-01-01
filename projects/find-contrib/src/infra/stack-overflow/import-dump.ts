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
/**
 * 並べ替えと、名前を引くために使うメモリ。
 * 単位はKiB。
 */
const CACHE_KIB = 1_000_000;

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

// --------------------------------------------------
// 一時の表に書きためる
// --------------------------------------------------

/**
 * ダンプは番号の順に並んでいない。
 * そのまま本番の表に足すと、離れた場所を何度も書き換えて遅くなる。
 * 一時の表に届いた順に書きため、最後に番号の順に並べて、一度に移す。
 */
const STAGING = `
  CREATE TEMP TABLE dump_users (id INTEGER PRIMARY KEY, name TEXT NOT NULL) STRICT;
  CREATE TEMP TABLE dump_questions (
    id INTEGER NOT NULL,
    owner_id INTEGER,
    created_at TEXT NOT NULL,
    -- 小文字のタグの、JSONの配列。
    tags TEXT NOT NULL,
    accepted_id INTEGER
  ) STRICT;
  CREATE TEMP TABLE dump_answers (
    id INTEGER NOT NULL,
    question_id INTEGER NOT NULL,
    user_id INTEGER,
    user_name TEXT NOT NULL,
    score INTEGER NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
`;

/** ファイルの1件ずつのデータの行を、まとめてsaveに渡し、件数を返す。 */
async function readRows(
  db: DatabaseSync,
  lines: AsyncIterable<string>,
  label: string,
  save: (row: string) => void,
): Promise<number> {
  let batch: string[] = [];
  let count = 0;
  let reportedAt = Date.now();
  /** たまった行を保存する。 */
  const flush = () => {
    transaction(db, () => batch.forEach(save));
    count += batch.length;
    batch = [];
  };
  for await (const line of lines) {
    if (!line.startsWith("  <row ")) continue;
    batch.push(line);
    if (batch.length < BATCH_SIZE) continue;
    flush();
    if (Date.now() - reportedAt < PROGRESS_INTERVAL_MS) continue;
    reportedAt = Date.now();
    console.log(`Stack Overflowの${label}: ${count}件読みました`);
  }
  flush();
  return count;
}

/** 質問か回答を1件、一時の表に足す関数を返す。 */
function createSavePost(db: DatabaseSync): (row: string) => void {
  const insertQuestion = db.prepare("INSERT INTO dump_questions VALUES (?, ?, ?, ?, ?)");
  const insertAnswer = db.prepare("INSERT INTO dump_answers VALUES (?, ?, ?, ?, ?, ?)");

  return (row) => {
    const type = attribute(row, "PostTypeId");
    const id = numberIn(row, "Id");
    const userId = numberIn(row, "OwnerUserId");
    if (type === "1" && numberIn(row, "AnswerCount")) {
      // タグは、「<c#><.net>」のように書かれている。
      const tags = attribute(row, "Tags")!.toLowerCase().slice(1, -1).split("><");
      const acceptedId = numberIn(row, "AcceptedAnswerId");
      insertQuestion.run(id, userId, createdAt(row), JSON.stringify(tags), acceptedId);
    }
    if (type === "2") {
      const name = publicName(attribute(row, "OwnerDisplayName") ?? "");
      const score = numberIn(row, "Score");
      insertAnswer.run(id, numberIn(row, "ParentId"), userId, name, score, createdAt(row));
    }
  };
}

// --------------------------------------------------
// 本番の表に移す
// --------------------------------------------------

/**
 * 一時の表の中身を、番号の順に本番の表へ移す。
 * ダンプより後に読んだ回答は、そのままにする。
 */
function moveToTables(db: DatabaseSync, dumpedAt: string): void {
  // 索引は、1件ずつ足すより、最後にまとめて作るほうが速い。
  const indexes = db
    .prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'answers'")
    .all() as { name: string; sql: string }[];
  for (const { name } of indexes) db.exec(`DROP INDEX ${name}`);

  db.exec(`
    INSERT OR IGNORE INTO questions (id, owner_id, created_at)
      SELECT id, owner_id, created_at FROM dump_questions ORDER BY id;
    INSERT OR IGNORE INTO question_tags (question_id, tag)
      SELECT q.id, t.value FROM dump_questions q, json_each(q.tags) t ORDER BY q.id, t.value;
  `);
  db.prepare(
    `INSERT INTO answers (id, question_id, user_id, user_name, score, accepted, created_at, fetched_at)
     SELECT a.id, a.question_id, a.user_id, COALESCE(u.name, a.user_name), a.score,
            a.id IN (SELECT accepted_id FROM dump_questions WHERE accepted_id IS NOT NULL),
            a.created_at, ?
     FROM dump_answers a LEFT JOIN dump_users u ON u.id = a.user_id
     WHERE true ORDER BY a.id
     ON CONFLICT (id) DO UPDATE SET
       question_id = excluded.question_id, user_id = excluded.user_id, user_name = excluded.user_name,
       score = excluded.score, accepted = excluded.accepted, fetched_at = excluded.fetched_at
     WHERE excluded.fetched_at > answers.fetched_at`,
  ).run(dumpedAt);

  for (const { sql } of indexes) db.exec(sql);
}

/**
 * ダンプの回答と、その質問を保存し、いちばん新しい回答の前の日までを終わったものとして記録する。
 * いちばん新しい日は、途中までのことがあるため、fetch.tsが読む。
 * 途中で止めると、前の内容のまま残る。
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
  for (const schema of ["main", "temp"]) db.exec(`PRAGMA ${schema}.cache_size = -${CACHE_KIB}`);
  db.exec(STAGING);

  const insertUser = db.prepare("INSERT INTO dump_users VALUES (?, ?)");
  await readRows(db, readLines("Users.xml"), "利用者", (row) => {
    insertUser.run(numberIn(row, "Id"), publicName(attribute(row, "DisplayName") ?? ""));
  });
  await readRows(db, readLines("Posts.xml"), "投稿", createSavePost(db));

  const { last } = db.prepare("SELECT MAX(created_at) AS last FROM dump_answers").get() as {
    last: string | null;
  };
  if (last === null) throw new CommandError("Posts.xmlに、回答が1件もありません。");
  const lastDay = last.slice(0, 10);

  console.log("読み終えました。番号の順に並べて保存しています。");
  transaction(db, () => {
    moveToTables(db, dumpedAt);
    addUnits(db, "day", daysInMonths(FIRST_MONTH, lastDay.slice(0, 7)));
    db.prepare(
      `UPDATE units SET status = 'done', fetched_at = $dumpedAt
       WHERE kind = 'day' AND name < $lastDay AND (fetched_at IS NULL OR fetched_at < $dumpedAt)`,
    ).run({ dumpedAt, lastDay });
  });

  db.exec("DROP TABLE dump_users; DROP TABLE dump_questions; DROP TABLE dump_answers");

  const { total } = db.prepare("SELECT COUNT(*) AS total FROM answers").get() as { total: number };
  console.log(
    `Stack Overflowのダンプを取り込みました。回答: ${total}件\n` +
      `${lastDay}から後は、取得で読んでください: node src/infra/stack-overflow/fetch.ts --from ${lastDay.slice(0, 7)} --to {最後の月}`,
  );
}
