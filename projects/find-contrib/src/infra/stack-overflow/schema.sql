-- Stack Overflowの取得で作る表。
-- 応答にある日時は、秒までのUTCで保存する。

-- 回答の付いた質問と、タグで読んだ質問。
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY,
  -- 退会した人なら、NULLになる。
  owner_id INTEGER,
  created_at TEXT NOT NULL
) STRICT;

-- 質問とタグの対応。
-- タグは小文字で保存する。
CREATE TABLE IF NOT EXISTS question_tags (
  question_id INTEGER NOT NULL,
  tag TEXT NOT NULL,
  PRIMARY KEY (question_id, tag)
) STRICT;

CREATE TABLE IF NOT EXISTS answers (
  id INTEGER PRIMARY KEY,
  question_id INTEGER NOT NULL,
  -- 退会した人なら、NULLになる。
  user_id INTEGER,
  user_name TEXT NOT NULL,
  score INTEGER NOT NULL,
  accepted INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  fetched_at TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS answers_created_at ON answers (created_at);
CREATE INDEX IF NOT EXISTS answers_question_id ON answers (question_id);
