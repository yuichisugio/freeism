-- Zennの取得で作る表。
-- 日時のうちpublished_atとbody_updated_atは、秒までのUTCで保存する。

-- サイトマップにある記事。
CREATE TABLE IF NOT EXISTS sitemap_articles (
  url TEXT PRIMARY KEY,
  fetched_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS articles (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  article_type TEXT NOT NULL,
  username TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  publication TEXT,
  published_at TEXT NOT NULL,
  body_updated_at TEXT,
  liked_count INTEGER NOT NULL,
  comments_count INTEGER NOT NULL,
  bookmarked_count INTEGER NOT NULL,
  body_letters_count INTEGER NOT NULL,
  fetched_at TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS articles_url ON articles (url);
CREATE INDEX IF NOT EXISTS articles_username ON articles (username);
CREATE INDEX IF NOT EXISTS articles_published_at ON articles (published_at);

-- 記事とトピックの対応。
CREATE TABLE IF NOT EXISTS article_topics (
  article_id INTEGER NOT NULL,
  topic TEXT NOT NULL,
  PRIMARY KEY (article_id, topic)
) STRICT;
