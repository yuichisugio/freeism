CREATE TABLE `idempotency_result` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`client_id` text,
	`operation` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`request_hash` text NOT NULL,
	`result_status` integer NOT NULL,
	`result_id` text,
	`result_body` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer,
	`follow_up_pending` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "idempotency_result_owner_check" CHECK(("idempotency_result"."user_id" IS NULL) <> ("idempotency_result"."client_id" IS NULL)),
	CONSTRAINT "idempotency_result_operation_check" CHECK("idempotency_result"."operation" IN ('EVALUATION_CRITERION_CREATE', 'POINT_PACKAGE_CREATE', 'DIRECT_EVALUATION_COMMIT', 'MONTHLY_EVALUATION_SETTING_COMMIT', 'TRANSFER_COMMIT', 'EXCHANGE_COMMIT', 'CLAIM_COMMIT', 'EVALUATION_CRITERION_CSV_COMMIT', 'POINT_PACKAGE_CSV_COMMIT', 'DIRECT_EVALUATION_CSV_COMMIT', 'MONTHLY_EVALUATION_SETTING_CSV_COMMIT', 'EXCHANGE_RATE_CSV_COMMIT', 'TRANSFER_CSV_COMMIT', 'EXCHANGE_CSV_COMMIT', 'ANNOUNCEMENT_SEND', 'SETTINGS_RESTORE_COMMIT', 'SETTLEMENT_DEBIT')),
	CONSTRAINT "idempotency_result_idempotency_key_check" CHECK(length("idempotency_result"."idempotency_key") BETWEEN 1 AND 255),
	CONSTRAINT "idempotency_result_request_hash_check" CHECK(length("idempotency_result"."request_hash") = 64 AND "idempotency_result"."request_hash" NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "idempotency_result_result_status_check" CHECK("idempotency_result"."result_status" BETWEEN 100 AND 599),
	CONSTRAINT "idempotency_result_result_body_check" CHECK(json_valid("idempotency_result"."result_body")),
	CONSTRAINT "idempotency_result_follow_up_pending_check" CHECK("idempotency_result"."follow_up_pending" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idempotency_result_user_operation_key_uidx` ON `idempotency_result` (`user_id`,`operation`,`idempotency_key`) WHERE "idempotency_result"."user_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `idempotency_result_client_operation_key_uidx` ON `idempotency_result` (`client_id`,`operation`,`idempotency_key`) WHERE "idempotency_result"."client_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `idempotency_result_expires_at_idx` ON `idempotency_result` (`expires_at`);