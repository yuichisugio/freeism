/**
 * 取得済みのCSVを取り込むコマンド。
 * node src/infra/chrome-web-store/import.ts --items items_basic.csv --unavailable unavailable_ids.csv --fetched-at 2026-12-30T22:59:00+09:00
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得済みのデータの取り込み」
 * @see ./import.test.ts
 */
import { runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parseImportArguments } from "../common/import.ts";
import { importItems } from "./import-csv.ts";

await runCommand(async () => {
  const files = parseImportArguments(["items", "unavailable"]);
  await importItems({
    db: openDatabase(databasePath("chrome-web-store"), new URL("./schema.sql", import.meta.url)),
    ...files,
  });
});
