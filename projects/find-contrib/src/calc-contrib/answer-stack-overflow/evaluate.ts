/**
 * stack-overflow.dbを読んで、回答の点を付ける。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「計算式」「出力」
 * @see ./evaluate.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { namesNotIn, readDatabase } from "../../infra/common/database.ts";
import {
  type Period,
  periodLabel,
  resolveRange,
  type TimeRange,
} from "../../infra/common/period.ts";
import type { Target } from "../../infra/common/target.ts";
import { coverage, fetchCommand } from "../../infra/stack-overflow/source.ts";
import type { Contribution } from "../common/contribution.ts";
import { degree } from "../common/score.ts";
import config from "./config.json" with { type: "json" };

const ORIGIN = "https://stackoverflow.com";

/**
 * 回答1件の貢献。
 * countは票で、マイナスは0にする。
 */
export type AnswerContribution = Contribution & { accepted: boolean };

/**
 * 期間に書かれた回答を、書かれた順に読む。
 * 退会した人の回答と、自分の質問への回答は除く。
 * tagsがあれば、そのどれかが付いた質問への回答だけにする。
 */
function* readAnswers(
  db: DatabaseSync,
  { range, target, tags }: { range: TimeRange; target: Target | null; tags: string[] | undefined },
): Generator<AnswerContribution> {
  const { max, half } = config.answer;
  const rows = db
    .prepare(
      `SELECT a.* FROM answers a JOIN questions q ON q.id = a.question_id
       WHERE a.created_at >= ? AND a.created_at < ?
         AND a.user_id IS NOT NULL AND a.user_id IS NOT q.owner_id
         ${
           tags
             ? `AND a.question_id IN (
                  SELECT question_id FROM question_tags
                  WHERE tag IN (SELECT value FROM json_each(?))
                )`
             : ""
         }
       ORDER BY a.created_at, a.id`,
    )
    .iterate(range.since, range.until, ...(tags ? [JSON.stringify(tags)] : []));

  for (const row of rows) {
    const accepted = Boolean(row.accepted);
    const votes = Math.max(row.score as number, 0);
    const answerDegree = accepted ? 1 : degree(votes, half);
    yield {
      kind: "answer",
      service: "stack-overflow",
      target: target?.name ?? null,
      user: row.user_name as string,
      userId: String(row.user_id),
      userUrl: `${ORIGIN}/users/${row.user_id}`,
      github: null,
      url: `${ORIGIN}/a/${row.id}`,
      date: row.created_at as string,
      count: votes,
      max,
      degree: answerDegree,
      points: max * answerDegree,
      accepted,
    };
  }
}

/**
 * 質問が1件もないタグがあれば、表示する。
 * 名前の間違いに気づけるようにするもので、本当に0件のこともあるため、止めない。
 */
function warnEmptyTags(db: DatabaseSync, tags: string[]): void {
  const empty = namesNotIn(db, tags, "SELECT tag FROM question_tags");
  if (empty.length === 0) return;
  console.log(`stackOverflowTagsに、質問が1件もない名前があります: ${empty.join("、")}`);
}

/**
 * 期間に書かれた回答の貢献と、表示する期間を返す。
 * 全期間は数千万件になるため、貢献は配列にせず、読むたびにデータベースから1件ずつ返す。
 * データが足りなければ、足りないものと取得のコマンドを表示するエラーを投げる。
 */
export function evaluateAnswers({
  database,
  period,
  target,
}: {
  database: string;
  period: Period;
  target: Target | null;
}): { contributions: Iterable<AnswerContribution>; label: string } {
  // 取得と同じく、タグは小文字で比べる。
  const tags = target?.stackOverflowTags.map((tag) => tag.toLowerCase());
  if (tags?.length === 0) {
    console.log("対象のファイルのstackOverflowTagsが空のため、0件になります。");
    return { contributions: [], label: periodLabel(period) };
  }

  const command = fetchCommand(period, target);
  const db = readDatabase(database, command);
  const { range, label } = resolveRange(period, coverage(db, target), command);
  if (tags) warnEmptyTags(db, tags);
  return {
    contributions: { [Symbol.iterator]: () => readAnswers(db, { range, target, tags }) },
    label,
  };
}
