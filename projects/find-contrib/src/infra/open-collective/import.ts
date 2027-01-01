/**
 * 取得済みの取引とアカウントのCSVから、opensourceの寄付を取り込むコマンド。
 * node src/infra/open-collective/import.ts --transactions oc_transactions.csv --accounts oc_accounts.csv --fetched-at 2026-12-31T20:17:00+09:00
 * 月ごとの件数を1回の通信で確かめるため、全期間では約16分かかる。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得済みのデータの取り込み」
 * @see ./import.test.ts
 */
import { createClient } from "../common/client.ts";
import { runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parseImportArguments } from "../common/import.ts";
import { clientOptions } from "./api.ts";
import { importDonations } from "./import-csv.ts";

await runCommand(async () => {
  const files = parseImportArguments(["transactions", "accounts"]);
  await importDonations({
    db: openDatabase(databasePath("open-collective"), new URL("./schema.sql", import.meta.url)),
    client: createClient(clientOptions(process.env.OPENCOLLECTIVE_TOKEN)),
    ...files,
  });
});
