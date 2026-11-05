import { primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { pointLedgerEntry } from "./point-ledger";

/**
 * URL候補を宛先にした対象の初回行と、その正規化したURL候補の組。
 * 受領で、Accountsの一覧のURLから未受領の対象を、URL宛ての全行を走査せずに引くために使う。
 * 行は、URL宛ての初回行を書く共通処理（`pointLedgerCommitQueries`）が同じbatchで、受取先キーのURL候補ごとに書く。
 * 受取先キーのURL候補は正規化済みのため、受取先キーから写す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#受領資格とaccounts一覧の照合
 * @see ../repositories/d1-point-ledger-queries.ts
 */
export const ledgerRecipientUrl = sqliteTable(
  "ledger_recipient_url",
  {
    normalizedUrl: text("normalized_url").notNull(),
    targetLedgerEntryId: text("target_ledger_entry_id")
      .notNull()
      .references(() => pointLedgerEntry.id),
  },
  (table) => [primaryKey({ columns: [table.normalizedUrl, table.targetLedgerEntryId] })],
);
