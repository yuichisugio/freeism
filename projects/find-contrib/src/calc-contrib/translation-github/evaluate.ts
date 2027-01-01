/**
 * github.dbを読んで、翻訳のパスのファイルを変えたPRを、1人1日1件にまとめて点を付ける。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「計算式」「出力」
 * @see ./evaluate.test.ts
 */
import { CommandError } from "../../infra/common/command.ts";
import { readDatabase } from "../../infra/common/database.ts";
import { type Period, periodLabel, resolveRange } from "../../infra/common/period.ts";
import type { Target } from "../../infra/common/target.ts";
import { coverage, fetchCommand, findNamed } from "../../infra/github/source.ts";
import type { Contribution } from "../common/contribution.ts";
import { DAY, firstOf, readRepositoryContributions } from "../common/github.ts";
import config from "./config.json" with { type: "json" };

const SELECT = firstOf(
  `
  SELECT repository_id, author_id AS user_id, 'pull/' || number AS path, merged_at AS date
  FROM pull_requests
  WHERE merged_at >= :since AND merged_at < :until AND (repository_id, number) IN (
    SELECT repository_id, number FROM path_pull_requests
    WHERE (repository_id, path) IN (
      SELECT value ->> 'id', value ->> 'path' FROM json_each(:reads)
    )
  )
`,
  DAY,
);

/**
 * 期間の翻訳の貢献と、表示する期間を返す。
 * データが足りなければ、足りないものと取得のコマンドを表示するエラーを投げる。
 */
export function evaluateTranslations({
  database,
  period,
  target,
  minStars,
}: {
  database: string;
  period: Period;
  target: Target | null;
  minStars?: string;
}): { contributions: Contribution[]; label: string } {
  if (!target || minStars !== undefined) {
    throw new CommandError("翻訳の評価は、--targetで対象のファイルを指定してください。");
  }
  if (target.translations.length === 0) {
    console.log("対象のファイルのtranslationsが空のため、0件になります。");
    return { contributions: [], label: periodLabel(period) };
  }

  const command = fetchCommand(period, { target });
  const db = readDatabase(database, command);
  try {
    const reads = target.translations.map(({ repository, path }) => {
      const [found] = findNamed(db, [repository], command);
      return { id: found!.id, path };
    });
    const { range, label } = resolveRange(period, coverage(db, reads), command);
    const contributions = readRepositoryContributions(db, {
      kind: "translation",
      max: config.translation.max,
      select: SELECT,
      parameters: { ...range, reads: JSON.stringify(reads) },
      target,
    });
    return { contributions: [...contributions], label };
  } finally {
    db.close();
  }
}
