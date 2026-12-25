CREATE TABLE `ledger_follow_up` (
	`origin_ledger_entry_id` text PRIMARY KEY NOT NULL,
	`idempotency_result_id` text NOT NULL,
	`evaluation_criterion_id` text NOT NULL,
	`affects_evaluation_total` integer NOT NULL,
	`reference_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`origin_ledger_entry_id`) REFERENCES `point_ledger_entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`idempotency_result_id`) REFERENCES `idempotency_result`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`evaluation_criterion_id`) REFERENCES `evaluation_criterion`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "ledger_follow_up_affects_evaluation_total_check" CHECK("ledger_follow_up"."affects_evaluation_total" IN (0, 1))
);
--> statement-breakpoint
CREATE INDEX `ledger_follow_up_reference_at_idx` ON `ledger_follow_up` (`reference_at`,`origin_ledger_entry_id`);--> statement-breakpoint
CREATE TABLE `monthly_evaluation_setting` (
	`target_evaluation_criterion_id` text NOT NULL,
	`evaluation_month` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`target_evaluation_criterion_id`, `evaluation_month`),
	FOREIGN KEY (`target_evaluation_criterion_id`) REFERENCES `evaluation_criterion`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE TABLE `monthly_evaluation_setting_version` (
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
	FOREIGN KEY (`source_evaluation_criterion_id`) REFERENCES `evaluation_criterion`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`target_evaluation_criterion_id`,`evaluation_month`) REFERENCES `monthly_evaluation_setting`(`target_evaluation_criterion_id`,`evaluation_month`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "monthly_evaluation_setting_version_evaluation_mode_check" CHECK("monthly_evaluation_setting_version"."evaluation_mode" IN ('DIRECT', 'SUBSTITUTION')),
	CONSTRAINT "monthly_evaluation_setting_version_substitution_check" CHECK(("monthly_evaluation_setting_version"."evaluation_mode" = 'DIRECT' AND "monthly_evaluation_setting_version"."source_evaluation_criterion_id" IS NULL AND "monthly_evaluation_setting_version"."coefficient" IS NULL) OR ("monthly_evaluation_setting_version"."evaluation_mode" = 'SUBSTITUTION' AND "monthly_evaluation_setting_version"."source_evaluation_criterion_id" IS NOT NULL AND "monthly_evaluation_setting_version"."coefficient" IS NOT NULL AND "monthly_evaluation_setting_version"."source_evaluation_criterion_id" <> "monthly_evaluation_setting_version"."target_evaluation_criterion_id"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `monthly_evaluation_setting_version_setting_effective_at_uidx` ON `monthly_evaluation_setting_version` (`target_evaluation_criterion_id`,`evaluation_month`,`effective_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `monthly_evaluation_setting_version_request_uidx` ON `monthly_evaluation_setting_version` (`actor_user_id`,`idempotency_key`,`target_evaluation_criterion_id`,`evaluation_month`);--> statement-breakpoint
CREATE TABLE `point_account` (
	`user_id` text NOT NULL,
	`evaluation_criterion_id` text NOT NULL,
	`balance` text DEFAULT '0' NOT NULL,
	`evaluation_total` text DEFAULT '0' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `evaluation_criterion_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`evaluation_criterion_id`) REFERENCES `evaluation_criterion`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `point_account_criterion_idx` ON `point_account` (`evaluation_criterion_id`);--> statement-breakpoint
CREATE TABLE `point_amount_visibility` (
	`user_id` text NOT NULL,
	`evaluation_criterion_id` text NOT NULL,
	`is_balance_public` integer DEFAULT false NOT NULL,
	`is_evaluation_total_public` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `evaluation_criterion_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`evaluation_criterion_id`) REFERENCES `evaluation_criterion`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "point_amount_visibility_is_balance_public_check" CHECK("point_amount_visibility"."is_balance_public" IN (0, 1)),
	CONSTRAINT "point_amount_visibility_is_evaluation_total_public_check" CHECK("point_amount_visibility"."is_evaluation_total_public" IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE `point_ledger_entry` (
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
	`correction_trigger_ledger_entry_id` text,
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
	FOREIGN KEY (`correction_trigger_ledger_entry_id`) REFERENCES `point_ledger_entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`monthly_evaluation_setting_version_id`) REFERENCES `monthly_evaluation_setting_version`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`receipt_representative_ledger_entry_id`) REFERENCES `point_ledger_entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`receipt_last_ledger_entry_id`) REFERENCES `point_ledger_entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "point_ledger_entry_entry_type_check" CHECK("point_ledger_entry"."entry_type" IN ('DIRECT_EVALUATION', 'SUBSTITUTION_EVALUATION', 'DISTRIBUTION_CREDIT', 'DISTRIBUTION_DEBIT', 'DISTRIBUTION_NOT_ESTABLISHED', 'TRANSFER_DEBIT', 'TRANSFER_CREDIT', 'EXCHANGE_DEBIT', 'EXCHANGE_CREDIT', 'SETTLEMENT_DEBIT')),
	CONSTRAINT "point_ledger_entry_is_correction_check" CHECK("point_ledger_entry"."is_correction" IN (0, 1)),
	CONSTRAINT "point_ledger_entry_affects_evaluation_total_check" CHECK("point_ledger_entry"."affects_evaluation_total" IN (0, 1)),
	CONSTRAINT "point_ledger_entry_recipient_type_check" CHECK("point_ledger_entry"."recipient_type" IN ('URL', 'ACCOUNTS_USER', 'PROVIDER_ACCOUNT', 'PROVIDER_USERNAME')),
	CONSTRAINT "point_ledger_entry_resolution_result_check" CHECK("point_ledger_entry"."resolution_result" IN ('MATCHED', 'NO_MATCH')),
	CONSTRAINT "point_ledger_entry_exchange_amount_basis_check" CHECK("point_ledger_entry"."exchange_amount_basis" IN ('SOURCE_AMOUNT', 'TARGET_AMOUNT')),
	CONSTRAINT "point_ledger_entry_recipient_profile_urls_check" CHECK(json_valid("point_ledger_entry"."recipient_profile_urls") AND json_type("point_ledger_entry"."recipient_profile_urls") = 'array' AND json_array_length("point_ledger_entry"."recipient_profile_urls") BETWEEN 1 AND 5),
	CONSTRAINT "point_ledger_entry_previous_check" CHECK(("point_ledger_entry"."target_ledger_entry_id" = "point_ledger_entry"."id") = ("point_ledger_entry"."previous_ledger_entry_id" IS NULL)),
	CONSTRAINT "point_ledger_entry_evaluation_month_check" CHECK(NOT ("point_ledger_entry"."entry_type" IN ('DIRECT_EVALUATION', 'SUBSTITUTION_EVALUATION', 'DISTRIBUTION_CREDIT', 'DISTRIBUTION_DEBIT', 'DISTRIBUTION_NOT_ESTABLISHED')) OR "point_ledger_entry"."evaluation_month" IS NOT NULL),
	CONSTRAINT "point_ledger_entry_parent_check" CHECK(NOT ("point_ledger_entry"."entry_type" IN ('DISTRIBUTION_CREDIT', 'DISTRIBUTION_DEBIT', 'DISTRIBUTION_NOT_ESTABLISHED')) OR "point_ledger_entry"."parent_ledger_entry_id" IS NOT NULL),
	CONSTRAINT "point_ledger_entry_recipient_check" CHECK(("point_ledger_entry"."recipient_profile_urls" IS NOT NULL) = ("point_ledger_entry"."recipient_type" IS 'URL') AND ("point_ledger_entry"."recipient_accounts_origin" IS NOT NULL) = ("point_ledger_entry"."recipient_type" IS 'ACCOUNTS_USER') AND ("point_ledger_entry"."recipient_accounts_user_id" IS NOT NULL) = ("point_ledger_entry"."recipient_type" IS 'ACCOUNTS_USER') AND ("point_ledger_entry"."recipient_provider" IS NOT NULL) = ("point_ledger_entry"."recipient_type" IS 'PROVIDER_ACCOUNT' OR "point_ledger_entry"."recipient_type" IS 'PROVIDER_USERNAME') AND ("point_ledger_entry"."recipient_provider_account_id" IS NOT NULL) = ("point_ledger_entry"."recipient_type" IS 'PROVIDER_ACCOUNT') AND ("point_ledger_entry"."recipient_provider_username" IS NOT NULL) = ("point_ledger_entry"."recipient_type" IS 'PROVIDER_USERNAME'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `point_ledger_entry_calculation_uidx` ON `point_ledger_entry` (`origin_ledger_entry_id`,CASE WHEN "correction_trigger_ledger_entry_id" IS NULL THEN '' ELSE "correction_trigger_ledger_entry_id" END,CASE WHEN "monthly_evaluation_setting_version_id" IS NULL THEN '' ELSE "monthly_evaluation_setting_version_id" END,CASE WHEN "parent_ledger_entry_id" IS NULL THEN '' ELSE "parent_ledger_entry_id" END,CASE WHEN "substitution_source_ledger_entry_id" IS NULL THEN '' ELSE "substitution_source_ledger_entry_id" END,`entry_type`,CASE WHEN "recipient_key" IS NULL THEN '' ELSE "recipient_key" END,`evaluation_criterion_id`,CASE WHEN "evaluation_month" IS NULL THEN '' ELSE "evaluation_month" END,`affects_evaluation_total`);--> statement-breakpoint
CREATE UNIQUE INDEX `point_ledger_entry_substitution_initial_uidx` ON `point_ledger_entry` (`monthly_evaluation_setting_version_id`,`substitution_source_ledger_entry_id`,`recipient_key`,`evaluation_criterion_id`) WHERE "point_ledger_entry"."entry_type" = 'SUBSTITUTION_EVALUATION' AND "point_ledger_entry"."is_correction" = 0;--> statement-breakpoint
CREATE UNIQUE INDEX `point_ledger_entry_input_row_uidx` ON `point_ledger_entry` (`actor_user_id`,`idempotency_key`,`input_row_number`) WHERE "point_ledger_entry"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `point_ledger_entry_previous_uidx` ON `point_ledger_entry` (`previous_ledger_entry_id`) WHERE "point_ledger_entry"."previous_ledger_entry_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `point_ledger_entry_target_idx` ON `point_ledger_entry` (`target_ledger_entry_id`);--> statement-breakpoint
CREATE INDEX `point_ledger_entry_origin_idx` ON `point_ledger_entry` (`origin_ledger_entry_id`);--> statement-breakpoint
CREATE INDEX `point_ledger_entry_parent_idx` ON `point_ledger_entry` (`parent_ledger_entry_id`);--> statement-breakpoint
CREATE INDEX `point_ledger_entry_user_created_at_idx` ON `point_ledger_entry` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `point_ledger_entry_unclaimed_criterion_month_idx` ON `point_ledger_entry` (`evaluation_criterion_id`,`evaluation_month`) WHERE "point_ledger_entry"."received_at" IS NULL AND "point_ledger_entry"."recipient_key" IS NOT NULL AND "point_ledger_entry"."id" = "point_ledger_entry"."target_ledger_entry_id";--> statement-breakpoint
CREATE INDEX `point_ledger_entry_criterion_month_idx` ON `point_ledger_entry` (`evaluation_criterion_id`,`evaluation_month`);--> statement-breakpoint
CREATE INDEX `point_ledger_entry_actor_idx` ON `point_ledger_entry` (`actor_user_id`) WHERE "point_ledger_entry"."actor_user_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `point_ledger_entry_request_idx` ON `point_ledger_entry` (`request_id`) WHERE "point_ledger_entry"."request_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `point_ledger_entry_unclaimed_evaluation_recipient_idx` ON `point_ledger_entry` (`evaluation_criterion_id`,`recipient_key`) WHERE "point_ledger_entry"."user_id" IS NULL AND "point_ledger_entry"."affects_evaluation_total" = 1;--> statement-breakpoint
CREATE INDEX `point_ledger_entry_evaluation_created_at_idx` ON `point_ledger_entry` (`evaluation_criterion_id`,`created_at`) WHERE "point_ledger_entry"."affects_evaluation_total" = 1;--> statement-breakpoint
CREATE INDEX `idempotency_result_follow_up_pending_created_at_idx` ON `idempotency_result` (`created_at`) WHERE "idempotency_result"."follow_up_pending" = 1;