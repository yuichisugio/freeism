-- 受領の契機（RECEIPT）を足すため、correction_triggerを作り直して種類のCHECKを替え、受領の代表行と閉包の種の列を足す。
-- point_ledger_entryの訂正の行がcorrection_triggerを参照するため、0009と同じくdefer_foreign_keysで外部キーの検査を遅らせ、最後に切って数を戻す。
-- 行は全列をそのまま写すため、作り直しの後も参照は保たれる。
-- 既存の契機は月別設定の契機だけのため、新しい列はNULLで写す（古い表にない列名は文字列として読まれるため、列名で選ばない）。
-- 作り直す表のCHECKは、新しい表名で作って改名するため、表名を付けずに書く。
-- URL候補の補助表は、既存のURL宛ての初回行の受取先キー（正規化済みのURL候補のJSON配列）から写す。
CREATE TABLE `ledger_recipient_url` (
	`normalized_url` text NOT NULL,
	`target_ledger_entry_id` text NOT NULL,
	PRIMARY KEY(`normalized_url`, `target_ledger_entry_id`),
	FOREIGN KEY (`target_ledger_entry_id`) REFERENCES `point_ledger_entry`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
PRAGMA defer_foreign_keys = on;--> statement-breakpoint
CREATE TABLE `__new_correction_trigger` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`monthly_evaluation_setting_version_id` text,
	`idempotency_result_id` text,
	`receipt_ledger_entry_id` text,
	`seeds` text,
	`reference_at` integer NOT NULL,
	`closure` text,
	`sweep_reference_at` integer,
	`sweep_origin_ledger_entry_id` text,
	`pending_group_origin_ledger_entry_id` text,
	`corrections_completed_at` integer,
	`completed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`monthly_evaluation_setting_version_id`) REFERENCES `monthly_evaluation_setting_version`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`idempotency_result_id`) REFERENCES `idempotency_result`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "correction_trigger_kind_check" CHECK("kind" IN ('MONTHLY_EVALUATION_SETTING', 'RECEIPT')),
	CONSTRAINT "correction_trigger_monthly_evaluation_setting_version_check" CHECK(("kind" = 'MONTHLY_EVALUATION_SETTING') = ("monthly_evaluation_setting_version_id" IS NOT NULL)),
	CONSTRAINT "correction_trigger_receipt_check" CHECK(("kind" = 'RECEIPT') = ("receipt_ledger_entry_id" IS NOT NULL AND "seeds" IS NOT NULL)),
	CONSTRAINT "correction_trigger_seeds_check" CHECK(json_valid("seeds") AND json_type("seeds") = 'array'),
	CONSTRAINT "correction_trigger_closure_check" CHECK(json_valid("closure") AND json_type("closure") = 'array'),
	CONSTRAINT "correction_trigger_sweep_check" CHECK(("sweep_reference_at" IS NULL) = ("sweep_origin_ledger_entry_id" IS NULL))
);
--> statement-breakpoint
INSERT INTO `__new_correction_trigger`("id", "kind", "monthly_evaluation_setting_version_id", "idempotency_result_id", "receipt_ledger_entry_id", "seeds", "reference_at", "closure", "sweep_reference_at", "sweep_origin_ledger_entry_id", "pending_group_origin_ledger_entry_id", "corrections_completed_at", "completed_at", "created_at") SELECT "id", "kind", "monthly_evaluation_setting_version_id", "idempotency_result_id", NULL, NULL, "reference_at", "closure", "sweep_reference_at", "sweep_origin_ledger_entry_id", "pending_group_origin_ledger_entry_id", "corrections_completed_at", "completed_at", "created_at" FROM `correction_trigger`;--> statement-breakpoint
DROP TABLE `correction_trigger`;--> statement-breakpoint
ALTER TABLE `__new_correction_trigger` RENAME TO `correction_trigger`;--> statement-breakpoint
CREATE UNIQUE INDEX `correction_trigger_monthly_evaluation_setting_version_uidx` ON `correction_trigger` (`monthly_evaluation_setting_version_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `correction_trigger_receipt_ledger_entry_uidx` ON `correction_trigger` (`receipt_ledger_entry_id`);--> statement-breakpoint
CREATE INDEX `correction_trigger_open_reference_at_idx` ON `correction_trigger` (`reference_at`,`id`) WHERE "correction_trigger"."completed_at" IS NULL;--> statement-breakpoint
CREATE INDEX `correction_trigger_idempotency_result_idx` ON `correction_trigger` (`idempotency_result_id`);--> statement-breakpoint
CREATE INDEX `point_ledger_entry_unclaimed_recipient_idx` ON `point_ledger_entry` (`recipient_key`) WHERE "point_ledger_entry"."received_at" IS NULL AND "point_ledger_entry"."recipient_key" IS NOT NULL AND "point_ledger_entry"."id" = "point_ledger_entry"."target_ledger_entry_id";--> statement-breakpoint
CREATE INDEX `point_ledger_entry_receipt_representative_idx` ON `point_ledger_entry` (`receipt_representative_ledger_entry_id`) WHERE "point_ledger_entry"."receipt_representative_ledger_entry_id" IS NOT NULL;--> statement-breakpoint
INSERT INTO `ledger_recipient_url`("normalized_url", "target_ledger_entry_id") SELECT url.value, entry.id FROM `point_ledger_entry` AS entry, json_each(substr(entry.recipient_key, 5)) AS url WHERE entry.id = entry.target_ledger_entry_id AND entry.recipient_key LIKE 'URL:%';--> statement-breakpoint
PRAGMA defer_foreign_keys = off;