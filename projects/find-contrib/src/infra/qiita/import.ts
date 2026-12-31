/**
 * 引き継ぎ資料のCSVを取り込むコマンド。
 * node src/infra/qiita/import.ts --articles articles.csv --authors authors.csv --fetched-at 2026-12-31T00:00:00+09:00
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「クラウド環境での全件取得」
 * @see ./import.test.ts
 */
import { parseArgs } from "node:util";

import { createClient } from "../common/client.ts";
import { CommandError, runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { authorization, quotaResetAt } from "./api.ts";
import { importQiita } from "./import-csv.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: {
      articles: { type: "string" },
      authors: { type: "string" },
      "fetched-at": { type: "string" },
    },
  });
  const { articles, authors, "fetched-at": written } = values;
  if (!articles || !authors || !written) {
    throw new CommandError("--articles、--authors、--fetched-atを、すべて指定してください。");
  }
  const fetchedAt = new Date(written);
  if (Number.isNaN(fetchedAt.getTime())) {
    throw new CommandError(`--fetched-atを日時として読めません: ${written}`);
  }

  await importQiita({
    db: openDatabase(databasePath("qiita"), new URL("./schema.sql", import.meta.url)),
    client: createClient({
      requestsPerSecond: 1,
      headers: authorization(process.env.QIITA_TOKEN),
      resumeAt: quotaResetAt,
    }),
    articles,
    authors,
    fetchedAt,
  });
});
