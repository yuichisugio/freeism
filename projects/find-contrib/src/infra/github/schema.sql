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

-- 良い反応（good）は、THUMBS_DOWN以外のリアクションと、Discussionの賛成票の数。
-- 悪い反応（bad）は、THUMBS_DOWNの数。
-- 文字数（characters）は、題名と本文の合計。

-- PR。
CREATE TABLE IF NOT EXISTS pull_requests (
  repository_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  author_id INTEGER,
  created_at TEXT NOT NULL,
  -- OPEN、CLOSED、MERGED。
  state TEXT NOT NULL,
  merged_at TEXT,
  -- マージでできたコミット。
  merge_commit_oid TEXT,
  -- マージされたものを含む。
  closed_at TEXT,
  closer_id INTEGER,
  -- 足した行と消した行の合計。
  lines INTEGER NOT NULL,
  characters INTEGER NOT NULL,
  good INTEGER NOT NULL,
  bad INTEGER NOT NULL,
  PRIMARY KEY (repository_id, number)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS issues (
  repository_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  author_id INTEGER,
  created_at TEXT NOT NULL,
  -- OPENか、閉じた理由（COMPLETED、NOT_PLANNED、DUPLICATE）。
  state TEXT NOT NULL,
  -- 開き直されたらNULL。
  closed_at TEXT,
  closer_id INTEGER,
  -- PRのマージかコミットで閉じたら1。
  closed_automatically INTEGER NOT NULL,
  characters INTEGER NOT NULL,
  good INTEGER NOT NULL,
  bad INTEGER NOT NULL,
  PRIMARY KEY (repository_id, number)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS discussions (
  repository_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  author_id INTEGER,
  created_at TEXT NOT NULL,
  -- OPENか、閉じた理由（RESOLVED、OUTDATED、DUPLICATE）。
  state TEXT NOT NULL,
  characters INTEGER NOT NULL,
  good INTEGER NOT NULL,
  bad INTEGER NOT NULL,
  -- 以下は、解決として選ばれた回答。
  -- 回答がないか、選ばれた日時が分からなければNULL。
  -- answer_idは、URLに使う番号。
  answer_id INTEGER,
  answerer_id INTEGER,
  answered_at TEXT,
  chosen_at TEXT,
  answer_characters INTEGER,
  answer_good INTEGER,
  answer_bad INTEGER,
  PRIMARY KEY (repository_id, number)
) STRICT, WITHOUT ROWID;

-- 既定のブランチのコミット。
CREATE TABLE IF NOT EXISTS commits (
  repository_id TEXT NOT NULL,
  oid TEXT NOT NULL,
  committed_at TEXT NOT NULL,
  authored_at TEXT NOT NULL,
  parent_count INTEGER NOT NULL,
  lines INTEGER NOT NULL,
  characters INTEGER NOT NULL,
  -- 通ったマージ済みのPRの番号。
  -- PRを通っていなければ0、調べていなければNULL。
  pull_request_number INTEGER,
  PRIMARY KEY (repository_id, oid)
) STRICT, WITHOUT ROWID;

-- コミットの作者の全員。
-- アカウントの分からない作者は入れない。
CREATE TABLE IF NOT EXISTS commit_authors (
  repository_id TEXT NOT NULL,
  oid TEXT NOT NULL,
  author_id INTEGER NOT NULL,
  PRIMARY KEY (repository_id, oid, author_id)
) STRICT, WITHOUT ROWID;

-- ほかの活動。
CREATE TABLE IF NOT EXISTS activities (
  repository_id TEXT NOT NULL,
  -- 活動のあった件の、URLのリポジトリに続く部分。
  -- pull/{番号}、issues/{番号}、discussions/{番号}、releases/tag/{タグ}、commit/{oid}。
  -- フォーク、スター、ウォッチは空の文字列。
  subject TEXT NOT NULL,
  -- review、comment、reaction、label、assign、release、fork、star、watch。
  kind TEXT NOT NULL,
  -- 件と種類の中で、行を区別する文字列。
  id TEXT NOT NULL,
  -- 活動した人。
  actor_id INTEGER,
  -- 活動した日時。
  -- ウォッチはNULL。
  acted_at TEXT,
  -- 活動そのもののURLの、リポジトリに続く部分。
  path TEXT NOT NULL,
  -- リアクションを付けられたものを書いた人。
  -- リアクションのほかはNULL。
  author_id INTEGER,
  -- 件が作られた日時。
  -- リアクションでは、付けられたコメントなどが書かれた日時。
  -- フォーク、スター、ウォッチ、リリースはNULL。
  subject_created_at TEXT,
  characters INTEGER NOT NULL DEFAULT 0,
  good INTEGER NOT NULL DEFAULT 0,
  bad INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (repository_id, subject, kind, id)
) STRICT, WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS activities_acted_at ON activities (repository_id, kind, acted_at);

-- 翻訳のパスのファイルを変えたPR。
-- 作成者とマージした日時は、pull_requestsに入れる。
CREATE TABLE IF NOT EXISTS path_pull_requests (
  repository_id TEXT NOT NULL,
  path TEXT NOT NULL,
  number INTEGER NOT NULL,
  PRIMARY KEY (repository_id, path, number)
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
