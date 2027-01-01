-- Zennの取得で作る表。
-- 応答にある日時は、秒までのUTCで保存する。
-- 記事のNULLにできる項目のうち、publicationとbody_updated_atのほかは、取り込んだCSVにない項目。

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
  user_id INTEGER,
  publication TEXT,
  published_at TEXT NOT NULL,
  body_updated_at TEXT,
  liked_count INTEGER NOT NULL,
  comments_count INTEGER,
  bookmarked_count INTEGER,
  body_letters_count INTEGER,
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

-- 記事のある執筆者。
CREATE TABLE IF NOT EXISTS authors (
  username TEXT PRIMARY KEY,
  github_username TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  username TEXT NOT NULL,
  price INTEGER NOT NULL,
  bestseller INTEGER NOT NULL,
  published_at TEXT NOT NULL,
  body_updated_at TEXT,
  liked_count INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS books_username ON books (username);

-- topicsは、空白区切りのトピック名。
CREATE TABLE IF NOT EXISTS scraps (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  username TEXT,
  publication TEXT,
  topics TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_comment_created_at TEXT,
  closed INTEGER NOT NULL,
  closed_at TEXT,
  archived INTEGER NOT NULL,
  can_others_post INTEGER NOT NULL,
  comments_count INTEGER NOT NULL,
  liked_count INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS scraps_username ON scraps (username);
