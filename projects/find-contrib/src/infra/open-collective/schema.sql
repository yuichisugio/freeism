-- Open Collectiveの取得で作る表。
-- 応答にある日時は、秒までのUTCで保存する。

CREATE TABLE IF NOT EXISTS donations (
  -- 取引の組。
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  -- ドルのセント。
  amount_cents INTEGER NOT NULL,
  -- あとで返金されたか。
  refunded INTEGER NOT NULL,
  donor_id TEXT NOT NULL,
  recipient_id TEXT NOT NULL,
  -- お金を預かった団体の名前。
  host TEXT,
  fetched_at TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS donations_created_at ON donations (created_at);
CREATE INDEX IF NOT EXISTS donations_donor_id ON donations (donor_id);

-- 寄付した人か団体。
CREATE TABLE IF NOT EXISTS donors (
  id TEXT PRIMARY KEY,
  -- URLの末尾の名前。
  slug TEXT NOT NULL,
  incognito INTEGER NOT NULL,
  -- 登録せずに寄付した人か。
  guest INTEGER NOT NULL,
  github_username TEXT
) STRICT;

-- 寄付先。
CREATE TABLE IF NOT EXISTS recipients (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  repository_url TEXT
) STRICT;

-- 寄付先の管理者。
-- やめた人も残すため、fetched_atは、管理者だと最後に確かめた日時になる。
CREATE TABLE IF NOT EXISTS admins (
  recipient_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  slug TEXT NOT NULL,
  github_username TEXT,
  -- 確かめたときの、寄付先の預かり先の名前。
  host TEXT,
  since TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (recipient_id, member_id)
) STRICT;
