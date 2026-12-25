-- 訂正の契機（correction_trigger）と、元取引が計算元に使った軸（ledger_origin_axis）を足す。
-- point_ledger_entryの訂正の契機の列を、外部キーの参照先ごと替えるため、表を作り直す。
-- monthly_evaluation_setting_versionへ既定値のないNOT NULLの列を足すため、表を作り直す。
-- D1はマイグレーションをトランザクションの中で実行し、PRAGMA foreign_keys=OFFが効かないため、外部キーの検査をdefer_foreign_keysで遅らせる。
-- 古い表を消すと、参照する行（作り直した表の行を含む）が遅延の違反として数えられるため、最後にdefer_foreign_keysを切って数を戻す。
-- 行は全列をそのまま写すため、作り直しの後も参照は保たれる。
-- 作り直す表のCHECKは、新しい表名で作って改名するため、表名を付けずに書く。
-- 既存の月別設定のバージョンは0009より前に試しに作った行だけのため、確定の検証値は空文字列で写す。
PRAGMA defer_foreign_keys = on;--> statement-breakpoint
CREATE TABLE `__new_monthly_evaluation_setting_version` (
	`id` text PRIMARY KEY NOT NULL,
	`target_evaluation_criterion_id` text NOT NULL,
	`evaluation_month` text NOT NULL,
	`evaluation_mode` text NOT NULL,
	`source_evaluation_criterion_id` text,
	`coefficient` text,
	`actor_user_id` text NOT NULL,
	`request_id` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`csv_row_number` integer,
	`effective_at` integer NOT NULL,
	`confirmation_hash` text NOT NULL,
	FOREIGN KEY (`source_evaluation_criterion_id`) REFERENCES `evaluation_criterion`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`target_evaluation_criterion_id`,`evaluation_month`) REFERENCES `monthly_evaluation_setting`(`target_evaluation_criterion_id`,`evaluation_month`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "monthly_evaluation_setting_version_evaluation_mode_check" CHECK("evaluation_mode" IN ('DIRECT', 'SUBSTITUTION')),
	CONSTRAINT "monthly_evaluation_setting_version_substitution_check" CHECK(("evaluation_mode" = 'DIRECT' AND "source_evaluation_criterion_id" IS NULL AND "coefficient" IS NULL) OR ("evaluation_mode" = 'SUBSTITUTION' AND "source_evaluation_criterion_id" IS NOT NULL AND "coefficient" IS NOT NULL AND "source_evaluation_criterion_id" <> "target_evaluation_criterion_id"))
);
--> statement-breakpoint
INSERT INTO `__new_monthly_evaluation_setting_version`("id", "target_evaluation_criterion_id", "evaluation_month", "evaluation_mode", "source_evaluation_criterion_id", "coefficient", "actor_user_id", "request_id", "idempotency_key", "csv_row_number", "effective_at", "confirmation_hash") SELECT "id", "target_evaluation_criterion_id", "evaluation_month", "evaluation_mode", "source_evaluation_criterion_id", "coefficient", "actor_user_id", "request_id", "idempotency_key", "csv_row_number", "effective_at", '' FROM `monthly_evaluation_setting_version`;--> statement-breakpoint
DROP TABLE `monthly_evaluation_setting_version`;--> statement-breakpoint
ALTER TABLE `__new_monthly_evaluation_setting_version` RENAME TO `monthly_evaluation_setting_version`;--> statement-breakpoint
CREATE UNIQUE INDEX `monthly_evaluation_setting_version_setting_effective_at_uidx` ON `monthly_evaluation_setting_version` (`target_evaluation_criterion_id`,`evaluation_month`,`effective_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `monthly_evaluation_setting_version_request_uidx` ON `monthly_evaluation_setting_version` (`actor_user_id`,`idempotency_key`,`target_evaluation_criterion_id`,`evaluation_month`);--> statement-breakpoint
CREATE TABLE `correction_trigger` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`monthly_evaluation_setting_version_id` text,
	`idempotency_result_id` text,
	`reference_at` integer NOT NULL,
	`closure` text,
	`sweep_reference_at` integer,
	`sweep_origin_ledger_entry_id` text,
	`corrections_completed_at` integer,
	`completed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`monthly_evaluation_setting_version_id`) REFERENCES `monthly_evaluation_setting_version`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`idempotency_result_id`) REFERENCES `idempotency_result`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "correction_trigger_kind_check" CHECK("correction_trigger"."kind" IN ('MONTHLY_EVALUATION_SETTING')),
	CONSTRAINT "correction_trigger_monthly_evaluation_setting_version_check" CHECK(("correction_trigger"."kind" = 'MONTHLY_EVALUATION_SETTING') = ("correction_trigger"."monthly_evaluation_setting_version_id" IS NOT NULL)),
	CONSTRAINT "correction_trigger_closure_check" CHECK(json_valid("correction_trigger"."closure") AND json_type("correction_trigger"."closure") = 'array'),
	CONSTRAINT "correction_trigger_sweep_check" CHECK(("correction_trigger"."sweep_reference_at" IS NULL) = ("correction_trigger"."sweep_origin_ledger_entry_id" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `correction_trigger_monthly_evaluation_setting_version_uidx` ON `correction_trigger` (`monthly_evaluation_setting_version_id`);--> statement-breakpoint
CREATE INDEX `correction_trigger_open_reference_at_idx` ON `correction_trigger` (`reference_at`,`id`) WHERE "correction_trigger"."completed_at" IS NULL;--> statement-breakpoint
CREATE INDEX `correction_trigger_idempotency_result_idx` ON `correction_trigger` (`idempotency_result_id`);--> statement-breakpoint
CREATE TABLE `__new_point_ledger_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`entry_type` text NOT NULL,
	`is_correction` integer DEFAULT false NOT NULL,
	`evaluation_criterion_id` text NOT NULL,
	`delta_amount` text NOT NULL,
	`affects_evaluation_total` integer NOT NULL,
	`evaluation_month` text,
	`evaluation_at` text,
	`created_at` integer NOT NULL,
	`origin_ledger_entry_id` text NOT NULL,
	`target_ledger_entry_id` text NOT NULL,
	`previous_ledger_entry_id` text,
	`parent_ledger_entry_id` text,
	`substitution_source_ledger_entry_id` text,
	`correction_trigger_id` text,
	`monthly_evaluation_setting_version_id` text,
	`recipient_key` text,
	`user_id` text,
	`recipient_type` text,
	`recipient_profile_urls` text,
	`recipient_accounts_origin` text,
	`recipient_accounts_user_id` text,
	`recipient_provider` text,
	`recipient_provider_account_id` text,
	`recipient_provider_username` text,
	`resolution_result` text,
	`resolved_accounts_origin` text,
	`resolved_accounts_user_id` text,
	`resolved_at` integer,
	`received_at` integer,
	`receipt_accounts_origin` text,
	`receipt_accounts_user_id` text,
	`receipt_request_id` text,
	`receipt_representative_ledger_entry_id` text,
	`receipt_last_ledger_entry_id` text,
	`version` integer DEFAULT 1 NOT NULL,
	`actor_user_id` text,
	`request_id` text,
	`idempotency_key` text,
	`input_row_number` integer,
	`memo` text,
	`exchange_amount_basis` text,
	`exchange_input_amount` text,
	`settlement_client_id` text,
	FOREIGN KEY (`evaluation_criterion_id`) REFERENCES `evaluation_criterion`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`origin_ledger_entry_id`) REFERENCES `point_ledger_entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`target_ledger_entry_id`) REFERENCES `point_ledger_entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`previous_ledger_entry_id`) REFERENCES `point_ledger_entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`parent_ledger_entry_id`) REFERENCES `point_ledger_entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`substitution_source_ledger_entry_id`) REFERENCES `point_ledger_entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`correction_trigger_id`) REFERENCES `correction_trigger`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`monthly_evaluation_setting_version_id`) REFERENCES `monthly_evaluation_setting_version`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`receipt_representative_ledger_entry_id`) REFERENCES `point_ledger_entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`receipt_last_ledger_entry_id`) REFERENCES `point_ledger_entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "point_ledger_entry_entry_type_check" CHECK("entry_type" IN ('DIRECT_EVALUATION', 'SUBSTITUTION_EVALUATION', 'DISTRIBUTION_CREDIT', 'DISTRIBUTION_DEBIT', 'DISTRIBUTION_NOT_ESTABLISHED', 'TRANSFER_DEBIT', 'TRANSFER_CREDIT', 'EXCHANGE_DEBIT', 'EXCHANGE_CREDIT', 'SETTLEMENT_DEBIT')),
	CONSTRAINT "point_ledger_entry_is_correction_check" CHECK("is_correction" IN (0, 1)),
	CONSTRAINT "point_ledger_entry_correction_trigger_check" CHECK(("is_correction" = 1) = ("correction_trigger_id" IS NOT NULL)),
	CONSTRAINT "point_ledger_entry_affects_evaluation_total_check" CHECK("affects_evaluation_total" IN (0, 1)),
	CONSTRAINT "point_ledger_entry_recipient_type_check" CHECK("recipient_type" IN ('URL', 'ACCOUNTS_USER', 'PROVIDER_ACCOUNT', 'PROVIDER_USERNAME')),
	CONSTRAINT "point_ledger_entry_resolution_result_check" CHECK("resolution_result" IN ('MATCHED', 'NO_MATCH')),
	CONSTRAINT "point_ledger_entry_exchange_amount_basis_check" CHECK("exchange_amount_basis" IN ('SOURCE_AMOUNT', 'TARGET_AMOUNT')),
	CONSTRAINT "point_ledger_entry_recipient_profile_urls_check" CHECK(json_valid("recipient_profile_urls") AND json_type("recipient_profile_urls") = 'array' AND json_array_length("recipient_profile_urls") BETWEEN 1 AND 5),
	CONSTRAINT "point_ledger_entry_previous_check" CHECK(("target_ledger_entry_id" = "id") = ("previous_ledger_entry_id" IS NULL)),
	CONSTRAINT "point_ledger_entry_evaluation_month_check" CHECK(NOT ("entry_type" IN ('DIRECT_EVALUATION', 'SUBSTITUTION_EVALUATION', 'DISTRIBUTION_CREDIT', 'DISTRIBUTION_DEBIT', 'DISTRIBUTION_NOT_ESTABLISHED')) OR "evaluation_month" IS NOT NULL),
	CONSTRAINT "point_ledger_entry_parent_check" CHECK(NOT ("entry_type" IN ('DISTRIBUTION_CREDIT', 'DISTRIBUTION_DEBIT', 'DISTRIBUTION_NOT_ESTABLISHED')) OR "parent_ledger_entry_id" IS NOT NULL),
	CONSTRAINT "point_ledger_entry_recipient_check" CHECK(("recipient_profile_urls" IS NOT NULL) = ("recipient_type" IS 'URL') AND ("recipient_accounts_origin" IS NOT NULL) = ("recipient_type" IS 'ACCOUNTS_USER') AND ("recipient_accounts_user_id" IS NOT NULL) = ("recipient_type" IS 'ACCOUNTS_USER') AND ("recipient_provider" IS NOT NULL) = ("recipient_type" IS 'PROVIDER_ACCOUNT' OR "recipient_type" IS 'PROVIDER_USERNAME') AND ("recipient_provider_account_id" IS NOT NULL) = ("recipient_type" IS 'PROVIDER_ACCOUNT') AND ("recipient_provider_username" IS NOT NULL) = ("recipient_type" IS 'PROVIDER_USERNAME'))
);
--> statement-breakpoint
INSERT INTO `__new_point_ledger_entry`("id", "entry_type", "is_correction", "evaluation_criterion_id", "delta_amount", "affects_evaluation_total", "evaluation_month", "evaluation_at", "created_at", "origin_ledger_entry_id", "target_ledger_entry_id", "previous_ledger_entry_id", "parent_ledger_entry_id", "substitution_source_ledger_entry_id", "correction_trigger_id", "monthly_evaluation_setting_version_id", "recipient_key", "user_id", "recipient_type", "recipient_profile_urls", "recipient_accounts_origin", "recipient_accounts_user_id", "recipient_provider", "recipient_provider_account_id", "recipient_provider_username", "resolution_result", "resolved_accounts_origin", "resolved_accounts_user_id", "resolved_at", "received_at", "receipt_accounts_origin", "receipt_accounts_user_id", "receipt_request_id", "receipt_representative_ledger_entry_id", "receipt_last_ledger_entry_id", "version", "actor_user_id", "request_id", "idempotency_key", "input_row_number", "memo", "exchange_amount_basis", "exchange_input_amount", "settlement_client_id") SELECT "id", "entry_type", "is_correction", "evaluation_criterion_id", "delta_amount", "affects_evaluation_total", "evaluation_month", "evaluation_at", "created_at", "origin_ledger_entry_id", "target_ledger_entry_id", "previous_ledger_entry_id", "parent_ledger_entry_id", "substitution_source_ledger_entry_id", NULL, "monthly_evaluation_setting_version_id", "recipient_key", "user_id", "recipient_type", "recipient_profile_urls", "recipient_accounts_origin", "recipient_accounts_user_id", "recipient_provider", "recipient_provider_account_id", "recipient_provider_username", "resolution_result", "resolved_accounts_origin", "resolved_accounts_user_id", "resolved_at", "received_at", "receipt_accounts_origin", "receipt_accounts_user_id", "receipt_request_id", "receipt_representative_ledger_entry_id", "receipt_last_ledger_entry_id", "version", "actor_user_id", "request_id", "idempotency_key", "input_row_number", "memo", "exchange_amount_basis", "exchange_input_amount", "settlement_client_id" FROM `point_ledger_entry`;--> statement-breakpoint
DROP TABLE `point_ledger_entry`;--> statement-breakpoint
ALTER TABLE `__new_point_ledger_entry` RENAME TO `point_ledger_entry`;--> statement-breakpoint
CREATE UNIQUE INDEX `point_ledger_entry_calculation_uidx` ON `point_ledger_entry` (`origin_ledger_entry_id`,CASE WHEN "correction_trigger_id" IS NULL THEN '' ELSE "correction_trigger_id" END,CASE WHEN "monthly_evaluation_setting_version_id" IS NULL THEN '' ELSE "monthly_evaluation_setting_version_id" END,CASE WHEN "parent_ledger_entry_id" IS NULL THEN '' ELSE "parent_ledger_entry_id" END,CASE WHEN "substitution_source_ledger_entry_id" IS NULL THEN '' ELSE "substitution_source_ledger_entry_id" END,`entry_type`,CASE WHEN "recipient_key" IS NULL THEN '' ELSE "recipient_key" END,`evaluation_criterion_id`,CASE WHEN "evaluation_month" IS NULL THEN '' ELSE "evaluation_month" END,`affects_evaluation_total`);--> statement-breakpoint
CREATE UNIQUE INDEX `point_ledger_entry_substitution_initial_uidx` ON `point_ledger_entry` (`evaluation_criterion_id`,`substitution_source_ledger_entry_id`,`recipient_key`) WHERE "point_ledger_entry"."entry_type" = 'SUBSTITUTION_EVALUATION' AND "point_ledger_entry"."is_correction" = 0;--> statement-breakpoint
CREATE UNIQUE INDEX `point_ledger_entry_input_row_uidx` ON `point_ledger_entry` (`actor_user_id`,`idempotency_key`,`input_row_number`) WHERE "point_ledger_entry"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `point_ledger_entry_previous_uidx` ON `point_ledger_entry` (`previous_ledger_entry_id`) WHERE "point_ledger_entry"."previous_ledger_entry_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `point_ledger_entry_target_idx` ON `point_ledger_entry` (`target_ledger_entry_id`);--> statement-breakpoint
CREATE INDEX `point_ledger_entry_origin_idx` ON `point_ledger_entry` (`origin_ledger_entry_id`);--> statement-breakpoint
CREATE INDEX `point_ledger_entry_parent_idx` ON `point_ledger_entry` (`parent_ledger_entry_id`);--> statement-breakpoint
CREATE INDEX `point_ledger_entry_correction_trigger_idx` ON `point_ledger_entry` (`correction_trigger_id`,`evaluation_criterion_id`) WHERE "point_ledger_entry"."correction_trigger_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `point_ledger_entry_substitution_source_idx` ON `point_ledger_entry` (`substitution_source_ledger_entry_id`) WHERE "point_ledger_entry"."substitution_source_ledger_entry_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `point_ledger_entry_origin_position_idx` ON `point_ledger_entry` (`created_at`,`id`) WHERE "point_ledger_entry"."id" = "point_ledger_entry"."origin_ledger_entry_id";--> statement-breakpoint
CREATE INDEX `point_ledger_entry_user_created_at_idx` ON `point_ledger_entry` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `point_ledger_entry_unclaimed_criterion_month_idx` ON `point_ledger_entry` (`evaluation_criterion_id`,`evaluation_month`) WHERE "point_ledger_entry"."received_at" IS NULL AND "point_ledger_entry"."recipient_key" IS NOT NULL AND "point_ledger_entry"."id" = "point_ledger_entry"."target_ledger_entry_id";--> statement-breakpoint
CREATE INDEX `point_ledger_entry_criterion_month_idx` ON `point_ledger_entry` (`evaluation_criterion_id`,`evaluation_month`);--> statement-breakpoint
CREATE INDEX `point_ledger_entry_actor_idx` ON `point_ledger_entry` (`actor_user_id`) WHERE "point_ledger_entry"."actor_user_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `point_ledger_entry_request_idx` ON `point_ledger_entry` (`request_id`) WHERE "point_ledger_entry"."request_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `point_ledger_entry_unclaimed_evaluation_recipient_idx` ON `point_ledger_entry` (`evaluation_criterion_id`,`recipient_key`) WHERE "point_ledger_entry"."user_id" IS NULL AND "point_ledger_entry"."affects_evaluation_total" = 1;--> statement-breakpoint
CREATE INDEX `point_ledger_entry_evaluation_created_at_idx` ON `point_ledger_entry` (`evaluation_criterion_id`,`created_at`) WHERE "point_ledger_entry"."affects_evaluation_total" = 1;--> statement-breakpoint
CREATE INDEX `point_ledger_entry_received_destination_idx` ON `point_ledger_entry` (`evaluation_criterion_id`,`received_at`) WHERE "point_ledger_entry"."received_at" IS NOT NULL AND "point_ledger_entry"."recipient_key" NOT LIKE 'USER:%' AND "point_ledger_entry"."affects_evaluation_total" = 1;--> statement-breakpoint
CREATE INDEX `point_ledger_entry_evaluation_result_idx` ON `point_ledger_entry` (`evaluation_criterion_id`,`created_at`,`id`) WHERE "point_ledger_entry"."entry_type" IN ('DIRECT_EVALUATION', 'SUBSTITUTION_EVALUATION') AND "point_ledger_entry"."id" = "point_ledger_entry"."target_ledger_entry_id";--> statement-breakpoint--> statement-breakpoint
CREATE TABLE `ledger_origin_axis` (
	`origin_ledger_entry_id` text NOT NULL,
	`evaluation_criterion_id` text NOT NULL,
	`kind` text NOT NULL,
	`reference_at` integer NOT NULL,
	PRIMARY KEY(`origin_ledger_entry_id`, `evaluation_criterion_id`, `kind`),
	FOREIGN KEY (`origin_ledger_entry_id`) REFERENCES `point_ledger_entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`evaluation_criterion_id`) REFERENCES `evaluation_criterion`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "ledger_origin_axis_kind_check" CHECK("ledger_origin_axis"."kind" IN ('WEIGHT', 'SUBSTITUTION_SOURCE'))
);
--> statement-breakpoint
CREATE INDEX `ledger_origin_axis_criterion_reference_at_idx` ON `ledger_origin_axis` (`evaluation_criterion_id`,`reference_at`,`origin_ledger_entry_id`);--> statement-breakpoint
PRAGMA defer_foreign_keys = off;
