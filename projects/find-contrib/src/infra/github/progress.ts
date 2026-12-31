/**
 * リポジトリの読んだ範囲と、読んでいる途中の位置の計算。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「読んだ範囲」
 * @see ./progress.test.ts
 */
import { nextMonth, toUtc } from "../common/period.ts";

/** 読み終えた範囲。 */
export type Range = {
  /**
   * 読んだ最初の月。
   * 空の文字列は、最初からを表す。
   */
  from: string;
  /** いつの時点までを読んだか。 */
  readAt: string;
};

/** 一緒に読む一覧。 */
export const CONNECTIONS = ["pullRequests", "issues", "discussions", "commits"] as const;
export type Connection = (typeof CONNECTIONS)[number];

/**
 * 読んでいる途中の位置。
 * fromとreadAtは、読み終えたときの範囲になる。
 */
export type Progress = Range & {
  /** 今読んでいる分を始めた日時。 */
  startedAt: string;
  /**
   * これより前に更新されたものが出たら止める日時。
   * 空の文字列なら、最後まで読む。
   */
  updatedSince: string;
  committedSince: string;
  /** 今読んでいる分で読んだページの数。 */
  pages: number;
  /**
   * 続きの位置。
   * 読み終えた一覧はnull、まだ読んでいない一覧は項目がない。
   */
  cursors: Partial<Record<Connection, string | null>>;
};

const HOUR_MS = 60 * 60 * 1000;
/** 回答を選んだ日時より、更新の日時が1秒古いことがある。 */
const UPDATE_MARGIN_MS = HOUR_MS;
/** コミットは、作った日時より後にpushされる。 */
const COMMIT_MARGIN_MS = 31 * 24 * HOUR_MS;
/** 手元の時計とGitHubの時計のずれ。 */
const CLOCK_MARGIN_MS = 60 * 1000;

const before = (time: string, ms: number) => toUtc(new Date(Date.parse(time) - ms).toISOString());

/** 期間の最初の月から、期間の終わりより後までを、読み終えているか。 */
export function isCovered(range: Range | undefined, period: { from: string; to: string }): boolean {
  return (
    range !== undefined && range.from <= period.from && `${nextMonth(period.to)}-01` <= range.readAt
  );
}

/**
 * fromの月から今までを足りるようにする、新しい読み取りを始める。
 * 前に読んだ範囲がfromの月を含めば、続きだけを読む。
 */
export function startRead(range: Range | undefined, from: string, now: string): Progress {
  const common = { readAt: now, startedAt: now, pages: 0, cursors: {} };
  if (range && range.from <= from) {
    return {
      ...common,
      from: range.from,
      updatedSince: before(range.readAt, UPDATE_MARGIN_MS),
      committedSince: before(range.readAt, COMMIT_MARGIN_MS),
    };
  }
  const start = from && `${from}-01T00:00:00Z`;
  return {
    ...common,
    from,
    updatedSince: start && before(start, UPDATE_MARGIN_MS),
    committedSince: start,
  };
}

/**
 * 読んでいる間に更新されて、一覧の先頭へ移ったものを、読み足す分を返す。
 * 1ページで読み終えていれば、抜けがないためundefinedを返す。
 * コミットは、始めた時点の先頭からの位置で読むため、抜けない。
 */
export function catchUp(progress: Progress, now: string): Progress | undefined {
  if (progress.pages < 2) return undefined;
  return {
    ...progress,
    startedAt: now,
    updatedSince: before(progress.startedAt, CLOCK_MARGIN_MS),
    pages: 0,
    cursors: { commits: null },
  };
}

/** 読み終えていない一覧を返す。 */
export function pendingConnections(progress: Progress, path: string): Connection[] {
  const wanted: readonly Connection[] = path === "" ? CONNECTIONS : ["commits"];
  return wanted.filter((name) => progress.cursors[name] !== null);
}

/**
 * 1ページ読んだあとの位置を返す。
 * cursorsは、読んだ一覧の続きの位置で、続きがなければnull。
 * すべて読み終えていれば、undefinedを返す。
 */
export function advance(
  progress: Progress,
  cursors: Progress["cursors"],
  path: string,
  now: string,
): Progress | undefined {
  const next = {
    ...progress,
    pages: progress.pages + 1,
    cursors: { ...progress.cursors, ...cursors },
  };
  if (pendingConnections(next, path).length > 0) return next;
  return path === "" ? catchUp(next, now) : undefined;
}
