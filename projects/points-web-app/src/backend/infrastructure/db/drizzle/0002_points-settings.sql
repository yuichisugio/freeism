CREATE TABLE `auto_distribution_setting_version` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`enabled` integer NOT NULL,
	`distribution_basis` text,
	`distribution_value` text,
	`effective_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "auto_distribution_setting_version_enabled_check" CHECK("auto_distribution_setting_version"."enabled" IN (0, 1)),
	CONSTRAINT "auto_distribution_setting_version_distribution_basis_check" CHECK("auto_distribution_setting_version"."distribution_basis" IN ('PERCENT', 'FIXED_AMOUNT')),
	CONSTRAINT "auto_distribution_setting_version_distribution_check" CHECK("auto_distribution_setting_version"."enabled" = 0 OR ("auto_distribution_setting_version"."distribution_basis" IS NOT NULL AND "auto_distribution_setting_version"."distribution_value" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `auto_distribution_setting_version_user_effective_at_uidx` ON `auto_distribution_setting_version` (`user_id`,`effective_at`);--> statement-breakpoint
CREATE TABLE `auto_distribution_target_version` (
	`auto_distribution_setting_version_id` text NOT NULL,
	`point_package_id` text NOT NULL,
	`weight` integer NOT NULL,
	`display_order` integer NOT NULL,
	PRIMARY KEY(`auto_distribution_setting_version_id`, `point_package_id`),
	FOREIGN KEY (`auto_distribution_setting_version_id`) REFERENCES `auto_distribution_setting_version`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`point_package_id`) REFERENCES `point_package`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "auto_distribution_target_version_weight_check" CHECK("auto_distribution_target_version"."weight" BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "auto_distribution_target_version_display_order_check" CHECK("auto_distribution_target_version"."display_order" BETWEEN 0 AND 99)
);
--> statement-breakpoint
CREATE INDEX `auto_distribution_target_version_package_idx` ON `auto_distribution_target_version` (`point_package_id`);--> statement-breakpoint
CREATE TABLE `evaluation_criterion` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`related_urls` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'INACTIVE' NOT NULL,
	`is_public` integer DEFAULT false NOT NULL,
	`transfer_enabled` integer DEFAULT true NOT NULL,
	`exchange_enabled` integer DEFAULT true NOT NULL,
	`buy_now_enabled` integer DEFAULT true NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_by_user_id` text NOT NULL,
	`status_changed_by_user_id` text,
	`status_changed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`status_changed_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "evaluation_criterion_related_urls_check" CHECK(json_valid("evaluation_criterion"."related_urls") AND json_type("evaluation_criterion"."related_urls") = 'array'),
	CONSTRAINT "evaluation_criterion_status_check" CHECK("evaluation_criterion"."status" IN ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "evaluation_criterion_is_public_check" CHECK("evaluation_criterion"."is_public" IN (0, 1)),
	CONSTRAINT "evaluation_criterion_transfer_enabled_check" CHECK("evaluation_criterion"."transfer_enabled" IN (0, 1)),
	CONSTRAINT "evaluation_criterion_exchange_enabled_check" CHECK("evaluation_criterion"."exchange_enabled" IN (0, 1)),
	CONSTRAINT "evaluation_criterion_buy_now_enabled_check" CHECK("evaluation_criterion"."buy_now_enabled" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `evaluation_criterion_organization_uidx` ON `evaluation_criterion` (`organization_id`);--> statement-breakpoint
CREATE TABLE `evaluation_criterion_version` (
	`id` text PRIMARY KEY NOT NULL,
	`evaluation_criterion_id` text NOT NULL,
	`auto_distribution_mode` text NOT NULL,
	`minimum_unit` text NOT NULL,
	`status` text NOT NULL,
	`effective_at` integer NOT NULL,
	FOREIGN KEY (`evaluation_criterion_id`) REFERENCES `evaluation_criterion`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "evaluation_criterion_version_auto_distribution_mode_check" CHECK("evaluation_criterion_version"."auto_distribution_mode" IN ('OWN_SHARE', 'ADDITIONAL_ISSUANCE')),
	CONSTRAINT "evaluation_criterion_version_status_check" CHECK("evaluation_criterion_version"."status" IN ('ACTIVE', 'INACTIVE'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `evaluation_criterion_version_criterion_effective_at_uidx` ON `evaluation_criterion_version` (`evaluation_criterion_id`,`effective_at`);--> statement-breakpoint
CREATE TABLE `exchange_rate` (
	`source_evaluation_criterion_id` text NOT NULL,
	`target_evaluation_criterion_id` text NOT NULL,
	`multiplier` text NOT NULL,
	`status` text DEFAULT 'ACTIVE' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`source_evaluation_criterion_id`, `target_evaluation_criterion_id`),
	FOREIGN KEY (`source_evaluation_criterion_id`) REFERENCES `evaluation_criterion`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`target_evaluation_criterion_id`) REFERENCES `evaluation_criterion`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "exchange_rate_direction_check" CHECK("exchange_rate"."source_evaluation_criterion_id" <> "exchange_rate"."target_evaluation_criterion_id"),
	CONSTRAINT "exchange_rate_status_check" CHECK("exchange_rate"."status" IN ('ACTIVE', 'DISABLED'))
);
--> statement-breakpoint
CREATE INDEX `exchange_rate_target_source_idx` ON `exchange_rate` (`target_evaluation_criterion_id`,`source_evaluation_criterion_id`);--> statement-breakpoint
CREATE TABLE `point_package` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`related_urls` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'INACTIVE' NOT NULL,
	`is_public` integer DEFAULT false NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_by_user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "point_package_related_urls_check" CHECK(json_valid("point_package"."related_urls") AND json_type("point_package"."related_urls") = 'array'),
	CONSTRAINT "point_package_status_check" CHECK("point_package"."status" IN ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "point_package_is_public_check" CHECK("point_package"."is_public" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `point_package_organization_uidx` ON `point_package` (`organization_id`);--> statement-breakpoint
CREATE TABLE `point_package_component_version` (
	`id` text PRIMARY KEY NOT NULL,
	`point_package_version_id` text NOT NULL,
	`component_type` text NOT NULL,
	`evaluation_criterion_id` text,
	`child_point_package_id` text,
	`weight` integer NOT NULL,
	`display_order` integer NOT NULL,
	FOREIGN KEY (`point_package_version_id`) REFERENCES `point_package_version`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`evaluation_criterion_id`) REFERENCES `evaluation_criterion`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`child_point_package_id`) REFERENCES `point_package`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "point_package_component_version_component_type_check" CHECK("point_package_component_version"."component_type" IN ('AXIS', 'PACKAGE')),
	CONSTRAINT "point_package_component_version_target_check" CHECK(("point_package_component_version"."component_type" = 'AXIS' AND "point_package_component_version"."evaluation_criterion_id" IS NOT NULL AND "point_package_component_version"."child_point_package_id" IS NULL) OR ("point_package_component_version"."component_type" = 'PACKAGE' AND "point_package_component_version"."evaluation_criterion_id" IS NULL AND "point_package_component_version"."child_point_package_id" IS NOT NULL)),
	CONSTRAINT "point_package_component_version_weight_check" CHECK("point_package_component_version"."weight" BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "point_package_component_version_display_order_check" CHECK("point_package_component_version"."display_order" BETWEEN 0 AND 999)
);
--> statement-breakpoint
CREATE INDEX `point_package_component_version_version_display_order_idx` ON `point_package_component_version` (`point_package_version_id`,`display_order`);--> statement-breakpoint
CREATE UNIQUE INDEX `point_package_component_version_version_criterion_uidx` ON `point_package_component_version` (`point_package_version_id`,`evaluation_criterion_id`) WHERE "point_package_component_version"."evaluation_criterion_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `point_package_component_version_version_child_package_uidx` ON `point_package_component_version` (`point_package_version_id`,`child_point_package_id`) WHERE "point_package_component_version"."child_point_package_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `point_package_component_version_criterion_idx` ON `point_package_component_version` (`evaluation_criterion_id`);--> statement-breakpoint
CREATE INDEX `point_package_component_version_child_package_idx` ON `point_package_component_version` (`child_point_package_id`);--> statement-breakpoint
CREATE TABLE `point_package_version` (
	`id` text PRIMARY KEY NOT NULL,
	`point_package_id` text NOT NULL,
	`status` text NOT NULL,
	`effective_at` integer NOT NULL,
	FOREIGN KEY (`point_package_id`) REFERENCES `point_package`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "point_package_version_status_check" CHECK("point_package_version"."status" IN ('ACTIVE', 'INACTIVE'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `point_package_version_package_effective_at_uidx` ON `point_package_version` (`point_package_id`,`effective_at`);