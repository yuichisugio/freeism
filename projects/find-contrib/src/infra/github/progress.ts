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

/** 更新されると、先頭へ移る一覧。 */
const UPDATED = ["pullRequests", "issues", "discussions"] as const;
/** 増えた分が、先頭に入る一覧。 */
const ADDED = ["commits", "releases", "forks", "stargazers", "commitComments", "watchers"] as const;
/** 一緒に読む一覧。 */
export const CONNECTIONS = [...UPDATED, ...ADDED] as const;
export type Connection = (typeof CONNECTIONS)[number];

/**
 * 読んでいる途中の位置。
 * fromとreadAtは、読み終えたときの範囲になる。
 */
export type Progress = Range & {
  /** 今読んでいる分を始めた日時。 */
  startedAt: string;
  /**
   * この日時より前に更新されたものは、保存しない。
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
/** コミットは、作った日時より後に、pushやマージで既定のブランチへ入る。 */
const COMMIT_MARGIN_MS = 31 * 24 * HOUR_MS;
/**
 * リリースの作った日時は、タグかコミットの日時になる。
 * 古いコミットに付けて公開されることがあるため、長くさかのぼる。
 */
const RELEASE_MARGIN_MS = 365 * 24 * HOUR_MS;
/** 手元の時計とGitHubの時計のずれ。 */
const CLOCK_MARGIN_MS = 60 * 1000;

const before = (time: string, ms: number) => toUtc(new Date(Date.parse(time) - ms).toISOString());

/**
 * 読みたい期間。
 * refreshBeforeがあれば、それより後の時点までを読む。
 */
export type Months = { from: string; to: string; refreshBefore?: string };

/** 期間の最初の月から、期間の終わりとrefreshBeforeより後までを、読み終えているか。 */
export function isCovered(
  range: Range | undefined,
  { from, to, refreshBefore = "" }: Months,
): boolean {
  return (
    range !== undefined &&
    range.from <= from &&
    `${nextMonth(to)}-01` <= range.readAt &&
    refreshBefore <= range.readAt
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
    committedSince: start && before(start, COMMIT_MARGIN_MS),
  };
}

/**
 * nameの一覧で、読むのをやめる日時を返す。
 * リリースの一覧は、公開した順ではなく、作った順に並んでいる。
 */
export const sinceOf = ({ updatedSince }: Progress, name: Connection): string =>
  name === "releases" ? updatedSince && before(updatedSince, RELEASE_MARGIN_MS) : updatedSince;

/**
 * 読んでいる間に更新されて、一覧の先頭へ移ったものを、読み足す分を返す。
 * 1ページで読み終えていれば、抜けがないためundefinedを返す。
 * いつも更新されているリポジトリでも終わるように、読み足しが1分以内に済んだときも、undefinedを返す。
 * 増えるだけの一覧は、始めた時点の先頭からの位置で読むため、抜けない。
 */
export function catchUp(progress: Progress, now: string): Progress | undefined {
  const { startedAt, readAt } = progress;
  const isCatchingUp = startedAt !== readAt;
  const isShort = Date.parse(now) - Date.parse(startedAt) < CLOCK_MARGIN_MS;
  if (progress.pages < 2 || (isCatchingUp && isShort)) return undefined;
  return {
    ...progress,
    startedAt: now,
    updatedSince: before(startedAt, CLOCK_MARGIN_MS),
    pages: 0,
    cursors: Object.fromEntries(ADDED.map((name) => [name, null])),
  };
}

/**
 * 読み終えていない一覧を返す。
 * 翻訳のパスでは、PRだけを読む。
 */
export function pendingConnections(progress: Progress, path: string): Connection[] {
  const wanted: readonly Connection[] = path === "" ? CONNECTIONS : ["pullRequests"];
  return wanted.filter((name) => progress.cursors[name] !== null);
}

/**
 * 1ページ読んだあとの位置を返す。
 * cursorsは、読んだ一覧の続きの位置で、続きがなければnull。
 */
export const advance = (progress: Progress, cursors: Progress["cursors"]): Progress => ({
  ...progress,
  pages: progress.pages + 1,
  cursors: { ...progress.cursors, ...cursors },
});
