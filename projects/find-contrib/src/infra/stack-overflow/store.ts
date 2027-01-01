/**
 * 応答から残す項目を選んで保存する。
 * 質問者の表示名は、ここで捨てる。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の決まり」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { upsert } from "../common/database.ts";
import { toUtc } from "../common/period.ts";
import { publicName } from "../common/public-name.ts";
import type { Question } from "./api.ts";

/** 1970年からの秒数を、保存する日時にする。 */
const toTime = (seconds: number) => toUtc(new Date(seconds * 1000).toISOString());

/**
 * 質問と、そのタグとすべての回答を保存する。
 * トランザクションの中で呼ぶ。
 */
export function saveQuestions(db: DatabaseSync, questions: Question[], fetchedAt: string): void {
  // 読み直した質問から、外れたタグと消えた回答を残さない。
  const deleteTags = db.prepare("DELETE FROM question_tags WHERE question_id = ?");
  const deleteAnswers = db.prepare("DELETE FROM answers WHERE question_id = ?");
  for (const {
    question_id: id,
    tags,
    owner,
    creation_date: createdAt,
    answers = [],
  } of questions) {
    upsert(db, "questions", {
      id,
      owner_id: owner?.user_id ?? null,
      created_at: toTime(createdAt),
    });
    deleteTags.run(id);
    for (const tag of tags) {
      upsert(db, "question_tags", { question_id: id, tag: tag.toLowerCase() });
    }
    deleteAnswers.run(id);
    for (const answer of answers) {
      upsert(db, "answers", {
        id: answer.answer_id,
        question_id: id,
        user_id: answer.owner?.user_id ?? null,
        user_name: publicName(answer.owner?.display_name ?? ""),
        score: answer.score,
        accepted: Number(answer.is_accepted),
        created_at: toTime(answer.creation_date),
        fetched_at: fetchedAt,
      });
    }
  }
}
