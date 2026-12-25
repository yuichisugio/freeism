-- 連携はBetter Authが保存するため、退会の確定と重なっても、退会した人の連携とトークンが残らないようにここで拒否する。
CREATE TRIGGER `account_reject_link_of_closed_user` BEFORE INSERT ON `account`
WHEN (NEW.`refresh_token` IS NOT NULL OR NEW.`provider_id` = 'accounts')
	AND (SELECT `profile_status` FROM `user` WHERE `id` = NEW.`user_id`) = 'CLOSED'
BEGIN
	SELECT RAISE(ABORT, 'user is closed');
END;
--> statement-breakpoint
CREATE TRIGGER `account_reject_token_of_closed_user` BEFORE UPDATE OF `refresh_token` ON `account`
WHEN NEW.`refresh_token` IS NOT NULL
	AND (SELECT `profile_status` FROM `user` WHERE `id` = NEW.`user_id`) = 'CLOSED'
BEGIN
	SELECT RAISE(ABORT, 'user is closed');
END;
