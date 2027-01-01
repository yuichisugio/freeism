-- パッケージの管理ツールの取得で作る表。

CREATE TABLE IF NOT EXISTS downloads (
  -- {管理ツール}:{名前}。対象のファイルに書いたとおりに保存する。
  package TEXT NOT NULL,
  month TEXT NOT NULL,
  -- 1か月分の数。
  downloads INTEGER NOT NULL,
  -- 数え方。monthは指定した月の合計、recentは直近の値、averageは累計の1か月の平均。
  basis TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (package, month)
) STRICT;
