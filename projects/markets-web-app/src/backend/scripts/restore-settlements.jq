# D1を過去の時点へ戻した後に、控えた精算の記録・利用者・連携を書き戻すSQLを作る。
# 控えは、`cf d1 query`の出力のまま、`--slurpfile`で表ごとに渡す。
# 手順：docs/operations/maintenance.ja.md#d1の復旧
# 仕様：docs/specification/v0.2.1/details/all.ja.md#db更新と失敗時の対応

def literal:
  if . == null then "NULL"
  elif type == "string" then "'" + gsub("'"; "''") + "'"
  else tostring end;

def insert($table):
  "INSERT INTO \($table) (\(keys_unsorted | join(", "))) VALUES (\([.[] | literal] | join(", ")))";

def upsert($table):
  insert($table) + " ON CONFLICT (id) DO UPDATE SET \([keys_unsorted[] | "\(.) = excluded.\(.)"] | join(", "));";

$user[0][0].results as $users
| $account[0][0].results as $accounts
| $auction[0][0].results as $auctions
| $bid[0][0].results as $bids
| $settlement[0][0].results as $settlements
| "DELETE FROM session;",
  "DELETE FROM account WHERE id NOT IN (\([$accounts[].id | literal] | join(", ")));",
  ($users[] | upsert("user")),
  ($accounts[] | upsert("account")),
  # `OPEN`でないオークションには`bid`を足せないため、最後の状態は`bid`の後に書く。
  ($auctions[] | .status = "OPEN" | upsert("auction")),
  ($bids[] | insert("bid") + " ON CONFLICT DO NOTHING;"),
  ($auctions[] | upsert("auction")),
  ($settlements[] | upsert("settlement"))
