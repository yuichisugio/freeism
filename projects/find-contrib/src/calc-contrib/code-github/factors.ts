/**
 * 活動の量から倍率を求めて、1件の点を付ける。
 * データベースを読まず、サイトの計算を試すところでも使う。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「GitHubでの活動の点」
 * @see ./factors.test.ts
 */
import type { Amounts, Factors } from "../common/contribution.ts";
import { degree as ratio } from "../common/score.ts";
import config from "./config.json" with { type: "json" };

/** 種類ごとの決まり。 */
type Rule = {
  /** 基本の点。 */
  max: number;
  /**
   * 作業量の倍率が1になる行数。
   * 省くと、作業量を見ない。
   */
  work?: number;
  reaction?: boolean;
  /**
   * 速さの倍率が1まで下がる日数。
   * 省くと、速さを見ない。
   */
  speed?: number;
  period?: boolean;
  /** 状態ごとの倍率。 */
  state?: Record<string, number>;
};

export type Kind = keyof typeof config.kinds;
export const KINDS = Object.keys(config.kinds) as Kind[];
const RULES: Record<Kind, Rule> = config.kinds;

// --------------------------------------------------
// 倍率
// --------------------------------------------------

const { work, reaction, speed, period } = config.factors;

/** 変えた行数と文字数の多さ。 */
const workFactor = (lines: number, characters: number, half: number) =>
  work.base + ratio(lines + characters / work.charactersPerLine, half);

/** ほかの人からの反応。 */
const reactionFactor = (good: number, bad: number) =>
  1 + reaction.good * ratio(good, reaction.half) - reaction.bad * ratio(bad, reaction.half);

/** limitの日数までの早さ。 */
const earlyFactor = (days: number, limit: number, weight: number) =>
  1 + weight * Math.max(0, 1 - days / limit);

// --------------------------------------------------
// 点
// --------------------------------------------------

/**
 * 1件の、倍率の積、点、倍率の内訳、使った量を返す。
 * 種類に当てはまらない量と、daysかrepositoryDaysのない倍率は、項目ごと省く。
 * config.jsonにない状態の倍率は、1とする。
 */
export function score(
  kind: Kind,
  { state = "", ...amounts }: Amounts & { state?: string },
): { degree: number; points: number; factors: Factors; amounts: Amounts } {
  const rule = RULES[kind];
  const { lines, characters, good, bad, days, repositoryDays } = amounts;
  const isTimed = rule.speed !== undefined && days !== undefined;
  const isDated = rule.period === true && repositoryDays !== undefined;

  const factors: Factors = {
    ...(rule.work && { work: workFactor(lines ?? 0, characters ?? 0, rule.work) }),
    ...(rule.reaction && { reaction: reactionFactor(good ?? 0, bad ?? 0) }),
    ...(isTimed && { speed: earlyFactor(days, rule.speed!, speed.weight) }),
    ...(isDated && { period: earlyFactor(repositoryDays, period.days, period.weight) }),
    ...(rule.state && { state: rule.state[state] ?? 1 }),
  };
  const degree = Object.values(factors).reduce((product, factor) => product * factor, 1);
  return {
    degree,
    points: rule.max * degree,
    factors,
    amounts: {
      ...(rule.work && { lines, characters }),
      ...(rule.reaction && { good, bad }),
      ...(isTimed && { days }),
      ...(isDated && { repositoryDays }),
    },
  };
}
