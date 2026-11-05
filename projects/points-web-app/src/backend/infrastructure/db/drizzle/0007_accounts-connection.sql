CREATE TABLE `accounts_connection` (
	`id` text PRIMARY KEY NOT NULL,
	`origin` text NOT NULL,
	`display_name` text NOT NULL,
	`client_id` text,
	`status` text DEFAULT 'PENDING_CLIENT_REGISTRATION' NOT NULL,
	`signing_public_jwk` text NOT NULL,
	`signing_private_key_ciphertext` text,
	`dpop_public_jwk` text NOT NULL,
	`dpop_private_key_ciphertext` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "accounts_connection_status_check" CHECK("accounts_connection"."status" IN ('PENDING_CLIENT_REGISTRATION', 'ACTIVE', 'WITHDRAWN')),
	CONSTRAINT "accounts_connection_display_name_check" CHECK(length("accounts_connection"."display_name") BETWEEN 1 AND 100),
	CONSTRAINT "accounts_connection_client_id_check" CHECK(("accounts_connection"."client_id" IS NULL OR length("accounts_connection"."client_id") BETWEEN 1 AND 255) AND ("accounts_connection"."status" <> 'ACTIVE' OR "accounts_connection"."client_id" IS NOT NULL) AND ("accounts_connection"."status" <> 'PENDING_CLIENT_REGISTRATION' OR "accounts_connection"."client_id" IS NULL)),
	CONSTRAINT "accounts_connection_signing_private_key_check" CHECK(("accounts_connection"."status" = 'WITHDRAWN') = ("accounts_connection"."signing_private_key_ciphertext" IS NULL)),
	CONSTRAINT "accounts_connection_dpop_private_key_check" CHECK(("accounts_connection"."status" = 'WITHDRAWN') = ("accounts_connection"."dpop_private_key_ciphertext" IS NULL)),
	CONSTRAINT "accounts_connection_signing_public_jwk_check" CHECK(json_valid("accounts_connection"."signing_public_jwk")),
	CONSTRAINT "accounts_connection_dpop_public_jwk_check" CHECK(json_valid("accounts_connection"."dpop_public_jwk"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_connection_open_origin_uidx` ON `accounts_connection` (`origin`) WHERE "accounts_connection"."status" <> 'WITHDRAWN';