/**
 * 取得済みの記事、本、スクラップのCSVを取り込むコマンド。
 * node src/infra/zenn/import.ts --articles zenn_articles_all.csv --books zenn_books.csv --scraps zenn_scraps.csv --fetched-at 2026-12-30T10:54:00+09:00
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得済みのデータの取り込み」
 * @see ./import.test.ts
 */
import { runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parseImportArguments } from "../common/import.ts";
import { importZenn } from "./import-csv.ts";

await runCommand(async () => {
  const files = parseImportArguments(["articles", "books", "scraps"]);
  await importZenn({
    db: openDatabase(databasePath("zenn"), new URL("./schema.sql", import.meta.url)),
    ...files,
  });
});
