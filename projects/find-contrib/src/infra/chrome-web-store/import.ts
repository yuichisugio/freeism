/**
 * 取得済みのCSVを取り込むコマンド。
 * node src/infra/chrome-web-store/import.ts --items items_basic.csv --unavailable unavailable_ids.csv --fetched-at 2026-12-30T22:59:00+09:00
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「クラウド環境での全件取得」
 * @see ./import.test.ts
 */
import { parseArgs } from "node:util";

import { CommandError, runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { importItems } from "./import-csv.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: {
      items: { type: "string" },
      unavailable: { type: "string" },
      "fetched-at": { type: "string" },
    },
  });
  const { items, unavailable, "fetched-at": written } = values;
  if (!items || !unavailable || !written) {
    throw new CommandError("--items、--unavailable、--fetched-atを、すべて指定してください。");
  }
  const fetchedAt = new Date(written);
  if (Number.isNaN(fetchedAt.getTime())) {
    throw new CommandError(`--fetched-atを日時として読めません: ${written}`);
  }

  await importItems({
    db: openDatabase(databasePath("chrome-web-store"), new URL("./schema.sql", import.meta.url)),
    items,
    unavailable,
    fetchedAt,
  });
});
