-- GitHub Sponsorsの取得で作る表。

-- 支援先と支援者のアカウント。
CREATE TABLE IF NOT EXISTS accounts (
  -- 数値のID。
  id INTEGER PRIMARY KEY,
  login TEXT NOT NULL,
  -- User、Organizationなど。
  type TEXT NOT NULL
) STRICT;

-- 支援した月。
CREATE TABLE IF NOT EXISTS sponsorships (
  sponsored_id INTEGER NOT NULL,
  sponsor_id INTEGER NOT NULL,
  -- YYYY-MM。
  month TEXT NOT NULL,
  PRIMARY KEY (sponsored_id, sponsor_id, month)
) STRICT, WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS sponsorships_month ON sponsorships (month);

-- 対象のファイルに書かれたリポジトリの支援先。
CREATE TABLE IF NOT EXISTS repository_maintainers (
  -- 小文字の{owner}/{repo}。
  repository TEXT NOT NULL,
  sponsored_id INTEGER NOT NULL,
  PRIMARY KEY (repository, sponsored_id)
) STRICT, WITHOUT ROWID;
