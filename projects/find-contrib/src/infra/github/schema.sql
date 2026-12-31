-- GitHubの取得で作る表。
-- 応答にある日時は、秒までのUTCで保存する。

CREATE TABLE IF NOT EXISTS repositories (
  id TEXT PRIMARY KEY,
  -- 今の名前。{owner}/{repo}の形。
  name TEXT NOT NULL COLLATE NOCASE,
  stars INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  -- 一覧で見た、最後の動きの日時。
  active_at TEXT,
  -- スター数の一覧にあった日時。
  -- 一覧から外れたらNULL。
  listed_at TEXT
) STRICT;

CREATE INDEX IF NOT EXISTS repositories_name ON repositories (name);

-- 対象のファイルに書かれた名前。
-- 名前が変わったリポジトリも、書かれた名前から見つける。
CREATE TABLE IF NOT EXISTS repository_names (
  name TEXT PRIMARY KEY COLLATE NOCASE,
  repository_id TEXT NOT NULL
) STRICT;

-- リポジトリごとの、読んだ範囲。
CREATE TABLE IF NOT EXISTS reads (
  repository_id TEXT NOT NULL,
  -- 翻訳のパス。
  -- 空の文字列は、リポジトリの全体。
  path TEXT NOT NULL,
  -- 読んだ最初の月。
  -- 空の文字列は、最初からを表す。
  from_month TEXT,
  -- いつの時点までを読んだか。
  -- 一度も読み終えていなければNULL。
  read_at TEXT,
  -- 読んでいる途中の位置のJSON。
  progress TEXT,
  PRIMARY KEY (repository_id, path)
) STRICT;

-- 貢献した人。
-- idは、GitHubの数値のID。
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  login TEXT NOT NULL,
  -- User、Bot、Organizationなど。
  type TEXT NOT NULL
) STRICT;

-- 以下の表の人の列は、削除されたアカウントならNULL。

-- マージされたPR。
CREATE TABLE IF NOT EXISTS pull_requests (
  repository_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  author_id INTEGER,
  merged_at TEXT NOT NULL,
  -- マージでできたコミット。
  merge_commit_oid TEXT,
  PRIMARY KEY (repository_id, number)
) STRICT, WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS pull_requests_merged_at ON pull_requests (merged_at);

-- マージされたPRを、レビューした人。
CREATE TABLE IF NOT EXISTS reviews (
  repository_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  reviewer_id INTEGER NOT NULL,
  PRIMARY KEY (repository_id, number, reviewer_id)
) STRICT, WITHOUT ROWID;

-- 完了として閉じたIssue。
CREATE TABLE IF NOT EXISTS issues (
  repository_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  author_id INTEGER,
  closed_at TEXT NOT NULL,
  PRIMARY KEY (repository_id, number)
) STRICT, WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS issues_closed_at ON issues (closed_at);

-- 解決として選ばれた回答。
-- numberは、Discussionの番号。
CREATE TABLE IF NOT EXISTS discussion_answers (
  repository_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  -- URLに使う、回答の番号。
  comment_id INTEGER NOT NULL,
  asker_id INTEGER,
  author_id INTEGER,
  chosen_at TEXT NOT NULL,
  PRIMARY KEY (repository_id, number)
) STRICT, WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS discussion_answers_chosen_at ON discussion_answers (chosen_at);

-- 既定のブランチのコミット。
CREATE TABLE IF NOT EXISTS commits (
  repository_id TEXT NOT NULL,
  oid TEXT NOT NULL,
  author_id INTEGER,
  committed_at TEXT NOT NULL,
  parent_count INTEGER NOT NULL,
  -- マージされたPRを通ったか。
  -- 調べていなければNULL。
  via_pull_request INTEGER,
  PRIMARY KEY (repository_id, oid)
) STRICT, WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS commits_committed_at ON commits (committed_at);

-- 翻訳のパスに入ったコミット。
CREATE TABLE IF NOT EXISTS path_commits (
  repository_id TEXT NOT NULL,
  path TEXT NOT NULL,
  oid TEXT NOT NULL,
  author_id INTEGER,
  committed_at TEXT NOT NULL,
  PRIMARY KEY (repository_id, path, oid)
) STRICT, WITHOUT ROWID;

-- 公開された脆弱性の報告。
CREATE TABLE IF NOT EXISTS advisories (
  -- GHSAから始まる番号。
  id TEXT PRIMARY KEY,
  -- 対象のリポジトリの、報告に書かれた名前。
  repository_name TEXT COLLATE NOCASE,
  published_at TEXT NOT NULL,
  withdrawn_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS advisory_credits (
  advisory_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  -- finder、reporterなど。
  role TEXT NOT NULL,
  PRIMARY KEY (advisory_id, user_id, role)
) STRICT, WITHOUT ROWID;
