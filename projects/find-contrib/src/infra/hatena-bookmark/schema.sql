-- はてなブックマークの件数の取得で作る表。

-- 記事ごとの件数。
CREATE TABLE IF NOT EXISTS bookmarks (
  url TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  fetched_at TEXT NOT NULL
) STRICT;
