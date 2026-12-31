-- 全サービスに共通の表。
-- 日時はtoISOString()の形で保存し、文字列のまま比べる。

-- 取得の単位。
-- fetched_atが回のstarted_at以降なら、その回で読み終えている。
CREATE TABLE IF NOT EXISTS units (
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT,
  fetched_at TEXT,
  PRIMARY KEY (kind, name)
) STRICT;

CREATE INDEX IF NOT EXISTS units_kind ON units (kind);
CREATE INDEX IF NOT EXISTS units_fetched_at ON units (fetched_at);

-- 月で分けない単位の、全件の取得1回分。
CREATE TABLE IF NOT EXISTS rounds (
  id INTEGER PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT
) STRICT;
