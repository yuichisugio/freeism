-- Qiitaの取得で作る表。
-- 応答にある日時は、秒までのUTCで保存する。

CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  username TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  organization TEXT,
  slide INTEGER NOT NULL,
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  liked_count INTEGER NOT NULL,
  stocks_count INTEGER NOT NULL,
  comments_count INTEGER NOT NULL,
  fetched_at TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS articles_username ON articles (username);
CREATE INDEX IF NOT EXISTS articles_published_at ON articles (published_at);

-- 記事とタグの対応。
-- タグは小文字で保存する。
CREATE TABLE IF NOT EXISTS article_topics (
  article_id TEXT NOT NULL,
  topic TEXT NOT NULL,
  PRIMARY KEY (article_id, topic)
) STRICT;

-- 記事のある執筆者。
CREATE TABLE IF NOT EXISTS authors (
  username TEXT PRIMARY KEY,
  github_username TEXT
) STRICT;
