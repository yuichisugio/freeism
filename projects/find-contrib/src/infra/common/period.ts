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
// 時刻と月の計算
// --------------------------------------------------

/** 日時を、秒までのUTCにする。 */
export function toUtc(value: string): string {
  return `${new Date(value).toISOString().slice(0, 19)}Z`;
}

/** YYYY-MMの次の月を返す。 */
export function nextMonth(month: string): string {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 7);
}

/** 月の最初の時刻を返す。 */
const monthStart = (month: string) => `${month}-01T00:00:00Z`;

// --------------------------------------------------
// 期間が足りるかの確認
// --------------------------------------------------

/**
 * 期間を時刻の範囲にする。
 * coveredは、取得したデータが足りている最後の月。
 * 足りなければ、足りない月と、取得のcommandを表示するエラーを投げる。
 */
export function resolveRange(
  period: Period,
  covered: string | undefined,
  command: string,
): TimeRange {
  const guide = `\n先に取得してください: ${command}`;
  if (period.all) {
    if (!covered) throw new CommandError(`全期間のデータがありません。${guide}`);
    return { since: "", until: monthStart(nextMonth(covered)) };
  }

  const { from, to } = period;
  if (!covered || covered < to) {
    const missing: string[] = [];
    let month = covered && covered >= from ? nextMonth(covered) : from;
    for (; month <= to; month = nextMonth(month)) missing.push(month);
    throw new CommandError(`データが足りない月があります: ${missing.join("、")}${guide}`);
  }
  return { since: monthStart(from), until: monthStart(nextMonth(to)) };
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
