-- スター数と依存の取得で作る表。

CREATE TABLE IF NOT EXISTS repositories (
  id TEXT PRIMARY KEY,
  -- 今の{owner}/{repo}。
  name TEXT NOT NULL,
  stars INTEGER NOT NULL,
  fetched_at TEXT NOT NULL
) STRICT;

-- 対象のファイルに書かれた名前（小文字）と、リポジトリの対応。
-- 名前を変えたリポジトリを、書かれた名前から引くために残す。
CREATE TABLE IF NOT EXISTS repository_names (
  name TEXT PRIMARY KEY,
  repository_id TEXT NOT NULL
) STRICT;

-- 直接の依存。
CREATE TABLE IF NOT EXISTS dependencies (
  repository_id TEXT NOT NULL,
  -- 依存を書いたファイルの、リポジトリの中のパス。
  path TEXT NOT NULL,
  manager TEXT NOT NULL,
  package TEXT NOT NULL,
  -- 依存先の{owner}/{repo}。分からなければNULL。
  repository TEXT,
  PRIMARY KEY (repository_id, path, manager, package)
) STRICT;
