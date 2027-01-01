/**
 * 取得を単位に分けて記録し、いつ止めても続きから読めるようにする。
 * 全件の取得1回分を「回」としてまとめる。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の決まり」
 * @see ./units.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { FetchError } from "./client.ts";
import { CommandError } from "./command.ts";
import { transaction } from "./database.ts";
import { type Coverage, lastFinishedMonth, monthsBetween, nextMonth } from "./period.ts";

/** 続けて失敗したら止める単位の数。 */
export const MAX_FAILURES_IN_ROW = 5;
export const PROGRESS_INTERVAL_MS = 30_000;

export type Unit = { kind: string; name: string };
export type Status = "done" | "unavailable";
export type Round = { id: number; startedAt: string; finishedAt: string | null };

// --------------------------------------------------
// 回と、取得が終わっている期間
// --------------------------------------------------

const ROUND_COLUMNS = "id, started_at AS startedAt, finished_at AS finishedAt";

/**
 * 今の回を返す。
 * 最後の回が終わっていて、今の月がその回を始めた月より後なら、新しい回を作る。
 * 最後の回を始めたのがrefreshBeforeより前なら、終わっていなくても、新しい回を作る。
 */
export function startRound(db: DatabaseSync, now: Date, refreshBefore = ""): Round {
  const startedAt = now.toISOString();
  const last = db.prepare(`SELECT ${ROUND_COLUMNS} FROM rounds ORDER BY id DESC LIMIT 1`).get() as
    | Round
    | undefined;
  if (last && last.startedAt >= refreshBefore) {
    const isPastMonth = startedAt.slice(0, 7) > last.startedAt.slice(0, 7);
    if (!last.finishedAt || !isPastMonth) return last;
  }
  return db
    .prepare(`INSERT INTO rounds (started_at) VALUES (?) RETURNING ${ROUND_COLUMNS}`)
    .get(startedAt) as Round;
}

/** 回が最後まで終わったことを記録する。 */
export function finishRound(db: DatabaseSync, round: Round, now: Date): void {
  db.prepare("UPDATE rounds SET finished_at = ? WHERE id = ?").run(now.toISOString(), round.id);
}

/**
 * 名前で指定した単位を読み直すかを決める、基準の回を返す。
 * 先月までの評価に使えるように、今月に読んでいないものを読む。
 * refreshBeforeのほうが遅ければ、それより前に読んだものも読む。
 */
export function monthRound(now: Date, refreshBefore = ""): Pick<Round, "startedAt"> {
  const monthStart = `${now.toISOString().slice(0, 7)}-01T00:00:00.000Z`;
  return { startedAt: refreshBefore > monthStart ? refreshBefore : monthStart };
}

/** 最後まで終わった回の、最後のものを始めた日時。 */
const FINISHED_ROUND_STARTED_AT =
  "SELECT started_at FROM rounds WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1";

/**
 * readAtに全体を読んだときに、取得が終わっている期間を返す。
 * 読んだ月の前の月までを、終わったとみなす。
 * 読み終えていなければ、readAtをundefinedにする。
 */
export function coverageAt(readAt: string | undefined): Coverage {
  if (readAt === undefined) return { all: undefined, missing: monthsBetween };

  const last = lastFinishedMonth(new Date(readAt));
  return {
    all: { from: "", to: last },
    missing: (from, to) => monthsBetween(from > last ? from : nextMonth(last), to),
  };
}

/** 最後まで終わった回で、取得が終わっている期間を返す。 */
export function roundCoverage(db: DatabaseSync): Coverage {
  return coverageAt(db.prepare(FINISHED_ROUND_STARTED_AT).get()?.started_at as string | undefined);
}

/**
 * 名前で指定した単位の、取得が終わっている期間を返す。
 * いちばん古く読んだ月の前の月までを、終わったとみなす。
 */
export function namedCoverage(db: DatabaseSync, kind: string, names: string[]): Coverage {
  const { count, oldest } = db
    .prepare(
      `SELECT COUNT(fetched_at) AS count, MIN(fetched_at) AS oldest FROM units
       WHERE kind = ? AND name IN (SELECT value FROM json_each(?))`,
    )
    .get(kind, JSON.stringify(names)) as { count: number; oldest: string | null };
  return coverageAt((count === new Set(names).size && oldest) || undefined);
}

/**
 * すべての単位を読み終えた月を返す。
 * 単位の名前は、YYYY-MMから始まる。
 */
export function finishedMonths(db: DatabaseSync, kind = "day"): string[] {
  return db
    .prepare(
      `SELECT substr(name, 1, 7) AS month FROM units WHERE kind = ?
       GROUP BY month HAVING COUNT(*) = COUNT(fetched_at) ORDER BY month`,
    )
    .all(kind)
    .map((row) => row.month as string);
}

/**
 * 月ごとに、すべての単位を読み終えたかで、取得が終わっている期間を返す。
 * 全期間は、取得を始めた最後の月までとし、途中で止めた取得を終わったとみなさない。
 */
export function monthlyCoverage(db: DatabaseSync, kind: string, firstMonth: string): Coverage {
  const finished = finishedMonths(db, kind);
  const { last } = db
    .prepare("SELECT MAX(substr(name, 1, 7)) AS last FROM units WHERE kind = ?")
    .get(kind) as { last: string | null };
  return {
    all: last === null ? undefined : { from: firstMonth, to: last },
    missing: (from, to) => monthsBetween(from, to).filter((month) => !finished.includes(month)),
  };
}

/**
 * 名前で指定したタグか、日ごとのすべての取得の、どちらかで終わっている期間を返す。
 * 全期間は、タグを読み終えた月の次の月から、日ごとの取得が続いている月までとする。
 * タグの取得がなければ、firstMonthから数える。
 */
export function tagOrDayCoverage(
  db: DatabaseSync,
  tagUnits: string[],
  firstMonth: string,
): Coverage {
  const { all, missing } = namedCoverage(db, "tag", tagUnits);
  const finished = finishedMonths(db, "day");
  let last = all?.to;
  let month = last === undefined ? firstMonth : nextMonth(last);
  for (; finished.includes(month); month = nextMonth(month)) last = month;
  return {
    all: last === undefined ? undefined : { from: all?.from ?? firstMonth, to: last },
    missing: (from, to) => missing(from, to).filter((month) => !finished.includes(month)),
  };
}

// --------------------------------------------------
// 単位
// --------------------------------------------------

/**
 * 未読の単位を足す。
 * ある単位はそのままにする。
 */
export function addUnits(db: DatabaseSync, kind: string, names: Iterable<string>): void {
  const insert = db.prepare("INSERT OR IGNORE INTO units (kind, name) VALUES (?, ?)");
  const insertAll = () => {
    for (const name of names) insert.run(kind, name);
  };
  // saveの中から呼ばれたら、その単位のトランザクションに含める。
  if (db.isTransaction) insertAll();
  else transaction(db, insertAll);
}

/**
 * kindsの単位のうち、まだ読んでいないものを返す。
 * roundがあれば、その回より前に読んだものも含める。
 */
export function unreadUnits(
  db: DatabaseSync,
  kinds: string[],
  round?: Pick<Round, "startedAt">,
): Unit[] {
  return db
    .prepare(
      `SELECT kind, name FROM units
       WHERE kind IN (${kinds.map(() => "?").join(", ")}) AND (fetched_at IS NULL OR fetched_at < ?)`,
    )
    .all(...kinds, round?.startedAt ?? "") as Unit[];
}

/**
 * namesの単位を足し、まだ読んでいないものをnamesの順に返す関数を返す。
 * roundがあれば、その回より前に読んだものも含める。
 */
export function unreadNamed(
  db: DatabaseSync,
  kind: string,
  names: string[],
  round?: Pick<Round, "startedAt">,
): () => Unit[] {
  addUnits(db, kind, names);
  return () => {
    const unread = new Set(unreadUnits(db, [kind], round).map(({ name }) => name));
    return names.filter((name) => unread.has(name)).map((name) => ({ kind, name }));
  };
}

/** namesのうち、最後まで終わった回で読んでいないものを返す。 */
export function unfinishedUnits(db: DatabaseSync, kind: string, names: string[]): string[] {
  const rows = db
    .prepare(
      `SELECT name FROM units WHERE kind = ? AND fetched_at >= (${FINISHED_ROUND_STARTED_AT})`,
    )
    .all(kind);
  const finished = new Set(rows.map((row) => row.name));
  return names.filter((name) => !finished.has(name));
}

/** 見られなかった単位の数を、種類の名前の順に返す。 */
function unavailableCounts(db: DatabaseSync): { kind: string; count: number }[] {
  return db
    .prepare(
      `SELECT kind, COUNT(*) AS count FROM units
       WHERE status = 'unavailable' GROUP BY kind ORDER BY kind`,
    )
    .all() as { kind: string; count: number }[];
}

// --------------------------------------------------
// 取得の結果
// --------------------------------------------------

/** 読めなかった単位があれば、一覧を書いたエラーを投げる。 */
export function checkFailures(failed: Iterable<string>): void {
  const names = [...failed];
  if (names.length === 0) return;
  throw new CommandError(
    `読めない単位がありました。同じコマンドで、残りを読み直してください。\n${names.join("\n")}`,
  );
}

/**
 * データベースにある件数と、種類ごとの見られなかった単位の件数を表示する。
 * 403で遮断されたものも見られないものになるため、欠けた量が分かるようにする。
 * tableは、件数を数える表の名前。
 */
export function printSummary(
  db: DatabaseSync,
  service: string,
  { label, table } = { label: "記事", table: "articles" },
): void {
  const { total } = db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get() as { total: number };
  const unavailable = unavailableCounts(db).map(({ kind, count }) => `${kind} ${count}件`);
  const lines = [`${service}の取得が終わりました。${label}: ${total}件`];
  if (unavailable.length > 0) lines.push(`見られなかった単位: ${unavailable.join("、")}`);
  console.log(lines.join("\n"));
}

// --------------------------------------------------
// 単位を読む
// --------------------------------------------------

/**
 * unreadが返す単位を、途中で増えたものも含めて、readに渡す。
 * FetchErrorになった単位は飛ばして、「種類 名前」で返す。
 * FetchErrorが5つ続くか、ほかのエラーが投げられたら、動いているものを待ってから投げる。
 */
export async function readAll<U extends Unit>({
  label,
  unread,
  concurrency,
  read,
}: {
  label: string;
  /** まだ読んでいない単位を返す。 */
  unread: () => U[];
  concurrency: number;
  /** 単位を読んで、保存と記録まで行う。 */
  read: (unit: U) => Promise<void>;
}): Promise<string[]> {
  /**
   * 読み始めた単位。
   * 失敗した単位を、同じ実行で取り出し直さない。
   */
  const taken = new Set<string>();
  let queue: U[] = [];
  let position = 0;
  /**
   * 次に読む単位を取り出す。
   * 並びを使い切ったら、増えた単位を読み直す。
   */
  const take = (): U | undefined => {
    if (position >= queue.length) {
      queue = unread().filter((unit) => !taken.has(`${unit.kind} ${unit.name}`));
      position = 0;
    }
    const unit = queue[position++];
    if (unit) taken.add(`${unit.kind} ${unit.name}`);
    return unit;
  };

  const failed: string[] = [];
  let readCount = 0;
  let failuresInRow = 0;
  /** 新しい単位を始めるのをやめる理由。 */
  let fatal: { error: unknown } | undefined;

  /**
   * 1つの単位を読み、結果を数える。
   * 投げない。
   */
  async function run(unit: U) {
    try {
      await read(unit);
      readCount++;
      failuresInRow = 0;
    } catch (error) {
      if (!(error instanceof FetchError)) {
        fatal ??= { error };
        return;
      }
      failed.push(`${unit.kind} ${unit.name}`);
      console.error(`${label}: ${unit.kind} ${unit.name}を飛ばします: ${error.message}`);
      if (++failuresInRow >= MAX_FAILURES_IN_ROW) {
        fatal ??= {
          error: new CommandError(
            `${MAX_FAILURES_IN_ROW}つの単位が続けて失敗したため、止めます: ${error.message}`,
          ),
        };
      }
    }
  }

  const progress = setInterval(() => {
    const remaining = unread().length - failed.length;
    console.log(`${label}: ${readCount}件読みました（残り${remaining}件）`);
  }, PROGRESS_INTERVAL_MS);
  try {
    const running = new Set<Promise<void>>();
    for (;;) {
      while (!fatal && running.size < concurrency) {
        const unit = take();
        if (!unit) break;
        const task: Promise<void> = run(unit).finally(() => running.delete(task));
        running.add(task);
      }
      if (running.size === 0) break;
      await Promise.race(running);
    }
  } finally {
    clearInterval(progress);
  }
  if (fatal) throw fatal.error;
  return failed;
}

/**
 * unitsの表の単位を、readAllで読む。
 * 1つの単位の保存と記録は、同じトランザクションにする。
 */
export function runUnits<T>(
  db: DatabaseSync,
  {
    label,
    unread,
    concurrency,
    now,
    fetch,
    save,
  }: {
    label: string;
    /** まだ読んでいない単位を返す。 */
    unread: () => Unit[];
    concurrency: number;
    now: () => Date;
    fetch: (unit: Unit) => Promise<T>;
    /** runUnitsのトランザクションの中で呼ぶ。 */
    save: (unit: Unit, result: T, fetchedAt: string) => Status;
  },
): Promise<string[]> {
  const record = db.prepare(
    "UPDATE units SET status = ?, fetched_at = ? WHERE kind = ? AND name = ?",
  );
  return readAll({
    label,
    unread,
    concurrency,
    read: async (unit) => {
      const result = await fetch(unit);
      const fetchedAt = now().toISOString();
      transaction(db, () => {
        const status = save(unit, result, fetchedAt);
        record.run(status, fetchedAt, unit.kind, unit.name);
      });
    },
  });
}
