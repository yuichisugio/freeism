-- Chromeウェブストアの取得で作る表。
-- ストアにある日時は、秒までのUTCで保存する。

-- サイトマップにあるURL。
-- 名前の入ったこのURLで読むと、転送されない。
CREATE TABLE IF NOT EXISTS sitemap_items (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL
) STRICT;

-- 公開中のアイテム。
-- typeは、extension、theme、hosted_app、packaged_appのどれか。
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT,
  users INTEGER,
  rating_average REAL,
  rating_count INTEGER,
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  publisher_id TEXT NOT NULL,
  publisher_name TEXT NOT NULL,
  official_site TEXT,
  fetched_at TEXT NOT NULL
) STRICT;
