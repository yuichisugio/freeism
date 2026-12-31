/**
 * 引き継ぎ資料のCSVを取り込むコマンド。
 * node src/infra/qiita/import.ts --articles articles.csv --authors authors.csv --fetched-at 2026-12-31T00:00:00+09:00
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得済みのデータの取り込み」
 * @see ./import.test.ts
 */
import { createClient } from "../common/client.ts";
import { runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parseImportArguments } from "../common/import.ts";
import { authorization, quotaResetAt } from "./api.ts";
import { importQiita } from "./import-csv.ts";

await runCommand(async () => {
  const files = parseImportArguments(["articles", "authors"]);
  await importQiita({
    db: openDatabase(databasePath("qiita"), new URL("./schema.sql", import.meta.url)),
    client: createClient({
      requestsPerSecond: 1,
      headers: authorization(process.env.QIITA_TOKEN),
      resumeAt: quotaResetAt,
    }),
    ...files,
  });
});
