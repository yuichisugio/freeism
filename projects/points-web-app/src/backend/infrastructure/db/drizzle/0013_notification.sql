CREATE TABLE `announcement` (
	`id` text PRIMARY KEY NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text,
	`audience` text NOT NULL,
	`content` text NOT NULL,
	`sender_user_id` text NOT NULL,
	`recipient_count` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`sender_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "announcement_target_type_check" CHECK("announcement"."target_type" IN ('APP', 'EVALUATION_CRITERION', 'POINT_PACKAGE', 'OAUTH_CLIENT')),
	CONSTRAINT "announcement_target_id_check" CHECK(("announcement"."target_type" = 'APP') = ("announcement"."target_id" IS NULL)),
	CONSTRAINT "announcement_audience_check" CHECK("announcement"."audience" IN ('CO_ADMINS', 'RELATED_USERS', 'BOTH')),
	CONSTRAINT "announcement_content_check" CHECK(json_valid("announcement"."content"))
);
--> statement-breakpoint
CREATE INDEX `announcement_target_created_at_idx` ON `announcement` (`target_type`,`target_id`,`created_at`,`id`);--> statement-breakpoint
CREATE TABLE `notification` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`notification_type` text NOT NULL,
	`announcement_id` text,
	`source_id` text,
	`payload` text NOT NULL,
	`read_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`announcement_id`) REFERENCES `announcement`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "notification_type_check" CHECK("notification"."notification_type" IN ('ANNOUNCEMENT', 'POINT_RESULT', 'ADMIN_ROLE_CHANGE', 'TARGET_STATUS_CHANGE')),
	CONSTRAINT "notification_announcement_check" CHECK(("notification"."notification_type" = 'ANNOUNCEMENT') = ("notification"."announcement_id" IS NOT NULL)),
	CONSTRAINT "notification_source_check" CHECK(("notification"."notification_type" = 'POINT_RESULT') = ("notification"."source_id" IS NOT NULL)),
	CONSTRAINT "notification_payload_check" CHECK(json_valid("notification"."payload"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notification_user_announcement_uidx` ON `notification` (`user_id`,`announcement_id`) WHERE "notification"."announcement_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `notification_user_source_uidx` ON `notification` (`user_id`,`source_id`) WHERE "notification"."source_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `notification_user_created_at_idx` ON `notification` (`user_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `notification_user_unread_idx` ON `notification` (`user_id`,`created_at`) WHERE "notification"."read_at" IS NULL;