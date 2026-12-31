/**
 * result.jsonlの1行にする貢献の型と、読み取り。
 * 書き込みは、output.tsが行う。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「出力」
 * @see ./output.test.ts
 */
import { open } from "node:fs/promises";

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
  degree: number;
  points: number;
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
