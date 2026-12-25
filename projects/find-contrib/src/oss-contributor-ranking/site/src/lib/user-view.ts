/**
 * 個人の結果の取得と、計算の示し方。
 * @see ../../../../../docs/specification/v0.2/main.ja.md ページ
 * @see ./user-view.test.ts
 */
import { weights as f1Weights } from "../../../config/formulas/f1.json";
import type { Formula } from "../../../core/formula.ts";
import type { UserContribution, UserResult } from "./data.ts";
import { formatCount, formatPoints } from "./format.ts";
import { findUser, normalizeLogin, shardOf } from "./user-shard.ts";

/**
 * 1つのOSSで得た点を、計算式に数値を入れた形で示す。
 * 重みは、表示している結果の計算式のものを渡す。
 */
export function describeCalculation(
  {
    ossPoints,
    commits,
    pullRequests,
    issues,
    activity,
    points,
  }: Pick<UserContribution, "ossPoints" | "commits" | "pullRequests" | "issues" | "activity" | "points">,
  weights: Formula["weights"] = f1Weights,
): string {
  const own = [
    `${formatCount(commits)}×${weights.commit}`,
    `${formatCount(pullRequests)}×${weights.pullRequest}`,
    `${formatCount(issues)}×${weights.issue}`,
  ].join(" + ");

  return `${formatPoints(ossPoints)} × (${own}) ÷ ${formatCount(activity)} = ${formatPoints(points)}`;
}

/**
 * URLの#の後ろから、GitHub名を取り出す。
 * 復号できない文字列は、そのまま名前として扱う。
 */
export function loginFromHash(hash: string): string {
  const encoded = hash.slice(1);
  try {
    return normalizeLogin(decodeURIComponent(encoded));
  } catch {
    return normalizeLogin(encoded);
  }
}

/**
 * 本人の結果が入っている1ファイルだけを取得する。
 * 対象のOSSでの活動が見つからなければnullを返す。
 * @throws 通信に失敗したか、ファイルを取得できないとき。
 */
export async function fetchUser(login: string): Promise<UserResult | null> {
  const response = await fetch(`/data/users/${await shardOf(login)}.json`);
  if (!response.ok) throw new Error(`個人の結果を取得できません：${response.status}`);

  return findUser(await response.json(), login);
}
