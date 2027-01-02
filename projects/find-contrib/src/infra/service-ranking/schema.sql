-- サービスの順位の取り込みで作る表。

-- 月ごとの、ドメインが入っている元データの区切り。
-- radarとcruxは「上位何位以内」の数で、元データになければNULL。
CREATE TABLE IF NOT EXISTS domains (
  month TEXT NOT NULL,
  domain TEXT NOT NULL,
  radar INTEGER,
  crux INTEGER,
  -- Radarが、ne.jpのようなサフィックスの全体をまとめた行なら1。
  is_suffix INTEGER NOT NULL,
  -- 所有会社。分からなければNULL。
  owner TEXT,
  PRIMARY KEY (month, domain)
) STRICT, WITHOUT ROWID;
