/**
 * result.jsonlの1行にする貢献の型と、読み取り。
 * 書き込みは、output.tsが行う。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「出力」
 * @see ./output.test.ts
 */
import { open } from "node:fs/promises";

/**
 * 点に掛けた倍率の内訳。
 * 当てはまらないものは、項目を省く。
 */
export type Factors = {
  /** 作業量。 */
  work?: number;
  /** 反応。 */
  reaction?: number;
  /** 速さ。 */
  speed?: number;
  /** 時期。 */
  period?: number;
  /** 状態。 */
  state?: number;
};

/**
 * 倍率の計算に使った量。
 * 当てはまらないものは、項目を省く。
 */
export type Amounts = {
  /** 変えた行数。 */
  lines?: number;
  /** 書いた文字数。 */
  characters?: number;
  /** 良い反応の数。 */
  good?: number;
  /** 悪い反応の数。 */
  bad?: number;
  /** 元の件が作られてから、対応するまでの日数。 */
  days?: number;
  /** リポジトリが作られてからの日数。 */
  repositoryDays?: number;
};

/**
 * 貢献1件。
 * 項目の順が、result.jsonlの項目の順になる。
 */
export type Contribution = {
  kind: string;
  /** infraのフォルダ名（github、zenn、stack-overflowなど）。 */
  service: string;
  target: string | null;
  user: string;
  userId: string | null;
  userUrl: string;
  github: string | null;
  url: string;
  /** UTCの日時。 */
  date: string;
  count: number | null;
  max: number;
  /** maxに掛ける値。 */
  degree: number;
  /** code-githubでは、悪い反応が多いとマイナスになる。 */
  points: number;
  /** code-githubだけが入れる。 */
  factors?: Factors;
  /** code-githubだけが入れる。 */
  amounts?: Amounts;
};

/** サービスの中でアカウントを区別するキーを返す。 */
export function accountKey(contribution: Contribution): string {
  return `${contribution.service}:${contribution.userId ?? contribution.user}`;
}

/** result.jsonlを1行ずつ読む。 */
export async function* readContributions(path: string): AsyncGenerator<Contribution> {
  const file = await open(path);
  for await (const line of file.readLines()) yield JSON.parse(line) as Contribution;
}
