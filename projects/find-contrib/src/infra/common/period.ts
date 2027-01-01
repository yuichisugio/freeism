/**
 * 取得と評価で共通の、期間の引数と月の計算。
 * 月は、UTCで区切る。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」
 * @see ./period.test.ts
 */
import { CommandError } from "./command.ts";

/**
 * 指定された期間。
 * fromとtoはYYYY-MMで、両端を含む。
 */
export type Period = { all: true } | { all: false; from: string; to: string };

/**
 * since以上、until未満の時刻の範囲。
 * 時刻は"2026-11-01T00:00:00Z"の形。
 * 全期間のsinceは空の文字列。
 */
export type TimeRange = { since: string; until: string };

// --------------------------------------------------
// 時刻、日、月の計算
// --------------------------------------------------

/** 日時を、秒までのUTCにする。 */
export function toUtc(value: string): string {
  return `${new Date(value).toISOString().slice(0, 19)}Z`;
}

/** 日付の次の日を返す。 */
export function nextDay(date: string): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

/** fromからtoまでの日付を、両端を含めて返す。 */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = nextDay(day)) days.push(day);
  return days;
}

/** YYYY-MMの次の月を返す。 */
export function nextMonth(month: string): string {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 7);
}

/** nowまでに終わった、最後の月を返す。 */
export function lastFinishedMonth(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1)).toISOString().slice(0, 7);
}

/** fromからtoまでの月にある、すべての日付（UTC）を返す。 */
export function daysInMonths(from: string, to: string): string[] {
  return daysBetween(`${from}-01`, `${nextMonth(to)}-01`).slice(0, -1);
}

/** fromからtoまでの月の、時刻の範囲を返す。 */
export const monthRange = (from: string, to: string): TimeRange => ({
  since: from && `${from}-01T00:00:00Z`,
  until: `${nextMonth(to)}-01T00:00:00Z`,
});

// --------------------------------------------------
// 期間の表示
// --------------------------------------------------

/** fromからtoまでの月を、両端を含めて返す。 */
export function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  for (let month = from; month <= to; month = nextMonth(month)) months.push(month);
  return months;
}

/** 1か月か、最初の月と最後の月を表示する文字列にする。 */
export const formatPeriod = (from: string, to: string) => (from === to ? from : `${from}〜${to}`);

/** データを読まずに0件にするときの、期間の表示。 */
export const periodLabel = (period: Period) =>
  period.all ? "全期間" : formatPeriod(period.from, period.to);

/**
 * 月の並びを表示する文字列にする。
 * 3か月以上続く月は、最初と最後だけにする。
 */
export function formatMonths(months: string[]): string {
  const runs: string[][] = [];
  for (const month of months) {
    const last = runs.at(-1);
    if (last && nextMonth(last.at(-1)!) === month) last.push(month);
    else runs.push([month]);
  }
  return runs
    .flatMap((run) => (run.length < 3 ? run : formatPeriod(run[0]!, run.at(-1)!)))
    .join("、");
}

/** 期間を、取得のコマンドの引数にする。 */
export function periodArguments(period: Period): string {
  if (period.all) return "--all";
  const { from, to } = period;
  return from === to ? `--month ${from}` : `--from ${from} --to ${to}`;
}

// --------------------------------------------------
// 期間が足りるかの確認
// --------------------------------------------------

/** サービスの取得が終わっている期間。 */
export type Coverage = {
  /**
   * 全期間の評価で使う月。
   * fromの空の文字列は、最初からを表す。
   * 終わった月がなければundefined。
   */
  all: { from: string; to: string } | undefined;
  /** fromからtoまでの、取得が終わっていない月を返す。 */
  missing(from: string, to: string): string[];
};

/**
 * 期間を、時刻の範囲と、表示する文字列にする。
 * 取得が足りなければ、足りない月と、取得のcommandを表示するエラーを投げる。
 */
export function resolveRange(
  period: Period,
  coverage: Coverage,
  command: string,
): { range: TimeRange; label: string } {
  const guide = `\n先に取得してください: ${command}`;
  const months = period.all ? coverage.all : period;
  if (!months) throw new CommandError(`全期間のデータがありません。${guide}`);

  const { from, to } = months;
  const missing = coverage.missing(from, to);
  if (missing.length > 0) {
    throw new CommandError(`データが足りない月があります: ${formatMonths(missing)}${guide}`);
  }
  return {
    range: monthRange(from, to),
    label: period.all ? `全期間（〜${to}）` : formatPeriod(from, to),
  };
}

// --------------------------------------------------
// 引数
// --------------------------------------------------

/** parseArgsのoptionsに展開して使う。 */
export const periodOptions = {
  month: { type: "string" },
  from: { type: "string" },
  to: { type: "string" },
  all: { type: "boolean" },
} as const;

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * --month、--from/--to、--allのどれか1つを読む。
 * nowの月より前の、終わった月だけを受け付ける。
 */
export function parsePeriod(
  values: { month?: string; from?: string; to?: string; all?: boolean },
  now: Date,
): Period {
  const { month, all } = values;
  const hasRange = values.from !== undefined || values.to !== undefined;
  if ([month !== undefined, hasRange, Boolean(all)].filter(Boolean).length !== 1) {
    throw new CommandError("期間は、--month、--fromと--to、--allのどれか1つを指定してください。");
  }
  if (all) return { all: true };

  const from = month ?? values.from;
  const to = month ?? values.to;
  if (from === undefined || to === undefined) {
    throw new CommandError("--fromと--toは、両方を指定してください。");
  }
  for (const value of [from, to]) {
    if (!MONTH_PATTERN.test(value)) {
      throw new CommandError(`月はYYYY-MMで指定してください: ${value}`);
    }
  }
  if (from > to) throw new CommandError(`--fromが--toより後です: ${from}、${to}`);
  if (to >= now.toISOString().slice(0, 7)) {
    throw new CommandError(`終わっていない月は指定できません: ${to}`);
  }
  return { all: false, from, to };
}

/** parseArgsのoptionsに展開して使う。 */
export const refreshOptions = { refresh: { type: "string" } } as const;

const REFRESH_PATTERN = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

/**
 * --refreshを読み、読み直しを始める日時を返す。
 * これより前に読んだ単位を読み直す。
 * 省かれていれば、何も読み直さないように、空の文字列を返す。
 */
export function parseRefresh(value: string | undefined, now: Date): string {
  if (value === undefined) return "";
  // 日付だけだとUTCとみなされるため、手元の時刻の0時を付ける。
  const date = new Date(value.includes("T") ? value : `${value}T00:00`);
  if (!REFRESH_PATTERN.test(value) || Number.isNaN(date.getTime())) {
    throw new CommandError(`--refreshは、YYYY-MM-DDかYYYY-MM-DDTHH:MMで指定してください: ${value}`);
  }
  // 先の日時にすると、読んだばかりの単位も読み直し、終わらない。
  if (date > now) throw new CommandError(`--refreshに、先の日時は指定できません: ${value}`);
  return date.toISOString();
}
