-- 入札は追記専用とし、更新と削除を拒否する。
CREATE TRIGGER `bid_reject_update` BEFORE UPDATE ON `bid`
BEGIN
	SELECT RAISE(ABORT, 'bid is append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `bid_reject_delete` BEFORE DELETE ON `bid`
BEGIN
	SELECT RAISE(ABORT, 'bid is append-only');
END;
--> statement-breakpoint
-- 精算は、終了後に入札の集合が変わらないことを前提に、入札から同じ結果を求める。
CREATE TRIGGER `bid_require_open_auction` BEFORE INSERT ON `bid`
WHEN (SELECT `status` FROM `auction` WHERE `id` = NEW.`auction_id`) IS NOT 'OPEN'
BEGIN
	SELECT RAISE(ABORT, 'auction is not open');
END;
--> statement-breakpoint
-- 結果に影響する項目は、オークションの開始以降に変えさせない。
CREATE TRIGGER `auction_fix_terms` BEFORE UPDATE ON `auction`
WHEN OLD.`status` <> 'SCHEDULED' AND (
	NEW.`seller_user_id` IS NOT OLD.`seller_user_id`
	OR NEW.`provider_id` IS NOT OLD.`provider_id`
	OR NEW.`package_names` IS NOT OLD.`package_names`
	OR NEW.`point_package_components` IS NOT OLD.`point_package_components`
	OR NEW.`quantity` IS NOT OLD.`quantity`
	OR NEW.`buy_now_price_tick_count` IS NOT OLD.`buy_now_price_tick_count`
)
BEGIN
	SELECT RAISE(ABORT, 'auction terms are fixed after the start');
END;
--> statement-breakpoint
-- 即時購入の数量は、精算の作成時に決める。
CREATE TRIGGER `settlement_fix_quantity` BEFORE UPDATE ON `settlement`
WHEN NEW.`quantity` IS NOT OLD.`quantity`
BEGIN
	SELECT RAISE(ABORT, 'settlement quantity is fixed');
END;
