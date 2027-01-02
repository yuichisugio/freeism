-- 読んでいるスナップショット。1行だけ入れる。
CREATE TABLE IF NOT EXISTS snapshot (
  date TEXT NOT NULL,
  -- スナップショットにあるファイルの数。
  files INTEGER NOT NULL
) STRICT;

-- 読み終えたファイル。文献と引用は、works/の同じ名前のファイルに入れる。
CREATE TABLE IF NOT EXISTS files (
  name TEXT PRIMARY KEY,
  -- 残した文献の数。
  works INTEGER NOT NULL,
  -- 残した文献の、参考文献の数。
  citations INTEGER NOT NULL,
  -- 文献のIDの最大値。
  max_id INTEGER NOT NULL
) STRICT;
