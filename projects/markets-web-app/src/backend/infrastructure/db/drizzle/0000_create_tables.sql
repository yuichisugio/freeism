CREATE TABLE `auction` (
	`id` text PRIMARY KEY NOT NULL,
	`seller_user_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`package_names` text DEFAULT '[]' NOT NULL,
	`point_package_components` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`external_urls` text DEFAULT '[]' NOT NULL,
	`quantity` integer NOT NULL,
	`starts_at` integer NOT NULL,
	`ends_at` integer NOT NULL,
	`buy_now_price_tick_count` text,
	`current_price` text DEFAULT '0' NOT NULL,
	`extension_threshold_seconds` integer,
	`extension_duration_seconds` integer,
	`max_extensions` integer,
	`extension_count` integer DEFAULT 0 NOT NULL,
	`status` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`seller_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "auction_status_check" CHECK("auction"."status" IN ('SCHEDULED', 'OPEN', 'CLOSING', 'CANCELLED')),
	CONSTRAINT "auction_package_names_check" CHECK(json_type("auction"."package_names") = 'array'),
	CONSTRAINT "auction_components_check" CHECK(json_type("auction"."point_package_components") = 'array'),
	CONSTRAINT "auction_external_urls_check" CHECK(json_type("auction"."external_urls") = 'array'),
	CONSTRAINT "auction_quantity_check" CHECK("auction"."quantity" >= 1),
	CONSTRAINT "auction_period_check" CHECK("auction"."starts_at" < "auction"."ends_at"),
	CONSTRAINT "auction_extension_rule_check" CHECK(("auction"."extension_threshold_seconds" IS NULL) = ("auction"."max_extensions" IS NULL) AND ("auction"."extension_duration_seconds" IS NULL) = ("auction"."max_extensions" IS NULL)),
	CONSTRAINT "auction_extension_range_check" CHECK("auction"."extension_threshold_seconds" BETWEEN 1 AND 3600 AND "auction"."extension_duration_seconds" BETWEEN 1 AND 3600 AND "auction"."max_extensions" BETWEEN 1 AND 100),
	CONSTRAINT "auction_extension_count_check" CHECK("auction"."extension_count" BETWEEN 0 AND coalesce("auction"."max_extensions", 0))
);
--> statement-breakpoint
CREATE INDEX `auction_status_starts_at_idx` ON `auction` (`status`,`starts_at`);--> statement-breakpoint
CREATE INDEX `auction_status_ends_at_idx` ON `auction` (`status`,`ends_at`);--> statement-breakpoint
CREATE INDEX `auction_created_at_idx` ON `auction` (`created_at`);--> statement-breakpoint
CREATE INDEX `auction_seller_created_at_idx` ON `auction` (`seller_user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL,
	`verified_accounts` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_provider_identity_uidx` ON `account` (`provider_id`,`account_id`);--> statement-breakpoint
CREATE INDEX `account_userId_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE TABLE `rate_limit` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`count` integer NOT NULL,
	`last_request` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rate_limit_key_unique` ON `rate_limit` (`key`);--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	`impersonated_by` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_token_unique` ON `session` (`token`);--> statement-breakpoint
CREATE INDEX `session_expires_at_idx` ON `session` (`expires_at`);--> statement-breakpoint
CREATE INDEX `session_userId_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`role` text,
	`banned` integer DEFAULT false,
	`ban_reason` text,
	`ban_expires` integer,
	`profile_status` text DEFAULT 'ACTIVE' NOT NULL,
	`external_accounts` text DEFAULT '[]' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `verification_expires_at_idx` ON `verification` (`expires_at`);--> statement-breakpoint
CREATE INDEX `verification_identifier_idx` ON `verification` (`identifier`);--> statement-breakpoint
CREATE TABLE `auto_bid` (
	`auction_id` text NOT NULL,
	`user_id` text NOT NULL,
	`auto_bid_max_tick_count` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`auction_id`, `user_id`),
	FOREIGN KEY (`auction_id`) REFERENCES `auction`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `bid` (
	`auction_id` text NOT NULL,
	`points_connection_id` text NOT NULL,
	`bid_type` text NOT NULL,
	`quantity` integer NOT NULL,
	`price_tick_count` text NOT NULL,
	`reached_sequence` integer NOT NULL,
	`bid_at` integer NOT NULL,
	PRIMARY KEY(`auction_id`, `reached_sequence`),
	FOREIGN KEY (`auction_id`) REFERENCES `auction`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`points_connection_id`) REFERENCES `account`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "bid_type_check" CHECK("bid"."bid_type" IN ('MANUAL', 'AUTO')),
	CONSTRAINT "bid_quantity_check" CHECK("bid"."quantity" >= 1)
);
--> statement-breakpoint
CREATE INDEX `bid_auction_connection_sequence_idx` ON `bid` (`auction_id`,`points_connection_id`,`reached_sequence`);--> statement-breakpoint
CREATE INDEX `bid_points_connection_idx` ON `bid` (`points_connection_id`);--> statement-breakpoint
CREATE TABLE `idempotency_result` (
	`actor_user_id` text NOT NULL,
	`operation` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`payload_hash` text NOT NULL,
	`response_status` integer NOT NULL,
	`response_body` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`actor_user_id`, `operation`, `idempotency_key`),
	FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idempotency_result_created_at_idx` ON `idempotency_result` (`created_at`);--> statement-breakpoint
CREATE TABLE `announcement` (
	`id` text PRIMARY KEY NOT NULL,
	`content` text NOT NULL,
	`sender_user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`sender_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "announcement_content_check" CHECK(json_type("announcement"."content") = 'object')
);
--> statement-breakpoint
CREATE TABLE `notification` (
	`id` text PRIMARY KEY NOT NULL,
	`recipient_user_id` text NOT NULL,
	`notification_type` text NOT NULL,
	`announcement_id` text,
	`target` text,
	`read_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`recipient_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`announcement_id`) REFERENCES `announcement`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "notification_type_check" CHECK("notification"."notification_type" IN ('ANNOUNCEMENT', 'BID_OUTBID', 'AUTO_BID_LIMIT_REACHED', 'AUCTION_CLOSED', 'AUCTION_WON', 'AUCTION_LOST', 'AUCTION_SETTLED', 'AUCTION_CANCELLED', 'SETTLEMENT_FAILED', 'BUY_NOW_SETTLED', 'BUY_NOW_FAILED', 'POINTS_REAUTH_REQUIRED', 'REVIEW_RECEIVED')),
	CONSTRAINT "notification_target_json_check" CHECK(json_type("notification"."target") = 'object'),
	CONSTRAINT "notification_subject_check" CHECK(("notification"."notification_type" = 'ANNOUNCEMENT') = ("notification"."announcement_id" IS NOT NULL) AND ("notification"."notification_type" = 'ANNOUNCEMENT') = ("notification"."target" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notification_announcement_recipient_uidx` ON `notification` (`announcement_id`,`recipient_user_id`);--> statement-breakpoint
CREATE INDEX `notification_recipient_created_at_idx` ON `notification` (`recipient_user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `auction_claim_token` (
	`id` text PRIMARY KEY NOT NULL,
	`settlement_id` text NOT NULL,
	`winner_user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`settlement_id`) REFERENCES `settlement`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`winner_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `auction_claim_token_hash_uidx` ON `auction_claim_token` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `auction_claim_token_settlement_winner_uidx` ON `auction_claim_token` (`settlement_id`,`winner_user_id`);--> statement-breakpoint
CREATE TABLE `settlement` (
	`id` text PRIMARY KEY NOT NULL,
	`auction_id` text NOT NULL,
	`points_connection_id` text,
	`quantity` integer,
	`idempotency_key` text NOT NULL,
	`sent_at` integer,
	`debited_at` integer,
	`rejected_users` text DEFAULT '[]' NOT NULL,
	`status` text NOT NULL,
	`next_attempt_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`auction_id`) REFERENCES `auction`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`points_connection_id`) REFERENCES `account`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "settlement_status_check" CHECK("settlement"."status" IN ('DEBITING', 'SETTLED', 'SETTLEMENT_FAILED', 'FAILED_RESTORED')),
	CONSTRAINT "settlement_rejected_users_check" CHECK(json_type("settlement"."rejected_users") = 'array'),
	CONSTRAINT "settlement_buy_now_check" CHECK(("settlement"."points_connection_id" IS NULL) = ("settlement"."quantity" IS NULL)),
	CONSTRAINT "settlement_quantity_check" CHECK("settlement"."quantity" >= 1),
	CONSTRAINT "settlement_restored_check" CHECK("settlement"."status" <> 'FAILED_RESTORED' OR "settlement"."points_connection_id" IS NOT NULL),
	CONSTRAINT "settlement_debited_at_check" CHECK("settlement"."debited_at" IS NULL OR "settlement"."status" = 'SETTLED')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `settlement_idempotency_key_uidx` ON `settlement` (`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `settlement_closing_auction_uidx` ON `settlement` (`auction_id`) WHERE "settlement"."points_connection_id" IS NULL;--> statement-breakpoint
CREATE INDEX `settlement_status_next_attempt_at_idx` ON `settlement` (`status`,`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `settlement_auction_idx` ON `settlement` (`auction_id`);--> statement-breakpoint
CREATE INDEX `settlement_points_connection_idx` ON `settlement` (`points_connection_id`);--> statement-breakpoint
CREATE TABLE `trade_review` (
	`settlement_id` text NOT NULL,
	`winner_user_id` text NOT NULL,
	`reviewer_user_id` text NOT NULL,
	`rating` integer NOT NULL,
	`comment` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`settlement_id`, `winner_user_id`, `reviewer_user_id`),
	FOREIGN KEY (`settlement_id`) REFERENCES `settlement`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`winner_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reviewer_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "trade_review_rating_check" CHECK("trade_review"."rating" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE INDEX `trade_review_winner_idx` ON `trade_review` (`winner_user_id`);--> statement-breakpoint
CREATE TABLE `watchlist` (
	`user_id` text NOT NULL,
	`auction_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `auction_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`auction_id`) REFERENCES `auction`(`id`) ON UPDATE no action ON DELETE no action
);
