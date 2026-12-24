# 保守の手順

運営者が、配信後のMarketsを監視し、DB・精算・鍵の問題を直すための手順です。
要件は仕様の[DB更新と失敗時の対応](../specification/v0.2.1/details/all.ja.md#db更新と失敗時の対応)と[基盤のセキュリティと運用監視](../specification/v0.2.1/details/all.ja.md#基盤のセキュリティと運用監視)に従います。

- [監視](#監視)
- [Workers Paidへの移行](#workers-paidへの移行)
- [表を作り直すマイグレーション](#表を作り直すマイグレーション)
- [D1の復旧](#d1の復旧)
- [失敗した精算の手直し](#失敗した精算の手直し)
- [鍵の更新](#鍵の更新)

コマンドは`projects/markets-web-app`で、zshで実行します。
対象の環境は、次の変数で指定します。
`DATABASE_ID`は`cloudflare.config.ts`の、対象の環境の`databaseId`です。

```bash
WORKER=markets-worker-production
DATABASE_ID=<D1のID>
```

D1の行を直す前に、同じ条件の`SELECT`で対象の行だけが返ることを確かめます。

## 監視

### ログ

- 例外と失敗は、CloudflareのダッシュボードのWorkers Logsで見ます。
- 利用者からの連絡は、応答の`requestId`で照合します。
- 今の要求を見るときは、次を実行します。

```bash
pnpm exec cf observability tail --worker "$WORKER"
```

### メトリクス

Analytics Engineのデータセットは、本番が`markets_ops_production`、stagingが`markets_ops_staging`です。

| 列        | 内容                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------ |
| `index1`  | イベント。`AUCTION_START_DELAY`、`AUCTION_CLOSE_DELAY`、`SETTLEMENT`、`SETTLEMENT_STALLED`、`SETTLEMENT_EXPIRED`のどれか |
| `blob4`   | 結果                                                                                                                     |
| `blob5`   | 精算の状態                                                                                                               |
| `double1` | 件数                                                                                                                     |
| `double2` | 所要時間（ミリ秒）                                                                                                       |
| `double3` | 遅延（秒）                                                                                                               |

件数は、間引きの割合`_sample_interval`を掛けて数えます。

```bash
pnpm exec cf analytics-engine sql query --body "<SQL>"
```

1日のイベントごとの件数です。
`SETTLEMENT_STALLED`と`SETTLEMENT_EXPIRED`があれば、[失敗した精算の手直し](#失敗した精算の手直し)で確かめます。

```sql
SELECT index1 AS event, blob4 AS outcome, blob5 AS status, SUM(_sample_interval * double1) AS total
FROM markets_ops_production
WHERE timestamp >= NOW() - INTERVAL '1' DAY
GROUP BY event, outcome, status
ORDER BY total DESC
```

オークションの開始と終了の遅延です。

```sql
SELECT index1 AS event, quantileExactWeighted(0.95)(double3, _sample_interval) AS p95_seconds, MAX(double3) AS max_seconds
FROM markets_ops_production
WHERE index1 IN ('AUCTION_START_DELAY', 'AUCTION_CLOSE_DELAY') AND timestamp >= NOW() - INTERVAL '1' DAY
GROUP BY event
```

期限切れで終わった精算の件数と、最も長い停滞時間です。

```sql
SELECT SUM(_sample_interval * double1) AS total, MAX(double3) AS max_stalled_seconds
FROM markets_ops_production
WHERE index1 = 'SETTLEMENT_EXPIRED' AND timestamp >= NOW() - INTERVAL '7' DAY
```

精算の所要時間の、1時間ごとの推移です。

```sql
SELECT toStartOfInterval(timestamp, INTERVAL '1' HOUR) AS hour, quantileExactWeighted(0.95)(double2, _sample_interval) AS p95_ms
FROM markets_ops_production
WHERE index1 = 'SETTLEMENT' AND timestamp >= NOW() - INTERVAL '7' DAY
GROUP BY hour
ORDER BY hour
```

Grafanaでは、[公式資料](https://developers.cloudflare.com/analytics/analytics-engine/grafana/)のとおりにデータソースを作り、日時の列に`timestamp`を選びます。
イベントごとの件数の推移です。

```sql
SELECT $timeSeries AS t, index1 AS event, SUM(_sample_interval * double1) AS total
FROM markets_ops_production
WHERE $timeFilter
GROUP BY event, t
ORDER BY t
```

## Workers Paidへの移行

無料枠の1日の上限は、同じアカウントの本番・staging・PRプレビューと、ほかのサービスで分け合います。
上限は仕様の[基盤のセキュリティと運用監視](../specification/v0.2.1/details/all.ja.md#基盤のセキュリティと運用監視)にあります。
次のどれかに当てはまったら、ダッシュボードでWorkers Paidへ替えます。

- D1、Workers、Durable Objectsのどれかの1日の利用量が、続けて上限に近づく。
- お知らせを送る人数が、1日に約25,000人へ近づく。お知らせは1人につきD1の4行を書くため、この人数でD1の1日10万行に達します。
- Workerの1回のCPU時間が10msを超え、要求が失敗する。

お知らせを送る前に、送る人数とその日のD1の書き込み行数を確かめます。

## 表を作り直すマイグレーション

`pnpm run db:generate`の出力に`DROP TABLE`と`ALTER TABLE … RENAME TO`があれば、表を作り直すマイグレーションです。
そのままでは、行のあるDBで外部キーのために失敗するか、表のトリガーが消えます。

- `user`は作り直さず、列の追加で済ませます。作り直すと、`account`と`session`の行がすべて消えることがあります。
- `auction`・`settlement`・`account`・`announcement`は、出力の`PRAGMA foreign_keys=OFF`を`PRAGMA defer_foreign_keys=ON`に、`PRAGMA foreign_keys=ON`を`PRAGMA defer_foreign_keys=OFF`に替えます。
- 次の表を作り直すときは、マイグレーションの最後に、元のファイルの`CREATE TRIGGER`を書き足します。
- `auction`を作り直すときは、先頭で`DROP TRIGGER bid_require_open_auction`を実行し、最後にこのトリガーも書き足します。

| 表           | トリガー                                                                    | 元のファイル                            |
| ------------ | --------------------------------------------------------------------------- | --------------------------------------- |
| `bid`        | `bid_reject_update`、`bid_reject_delete`、`bid_require_open_auction`        | `0001_create_triggers.sql`              |
| `auction`    | `auction_fix_terms`                                                         | `0001_create_triggers.sql`              |
| `settlement` | `settlement_fix_quantity`                                                   | `0001_create_triggers.sql`              |
| `account`    | `account_reject_link_of_closed_user`、`account_reject_token_of_closed_user` | `0002_reject_links_of_closed_users.sql` |

見本データの入ったローカルのD1で確かめてから、配信します。
`pnpm run dev:sample`で見本データを入れ、マイグレーションの前後で次のコマンドを実行します。

```bash
pnpm exec cf d1 raw 00000000-0000-4000-8000-000000000001 --local \
  --sql "SELECT (SELECT COUNT(*) FROM user) AS user, (SELECT COUNT(*) FROM account) AS account, (SELECT COUNT(*) FROM session) AS session, (SELECT COUNT(*) FROM auction) AS auction, (SELECT COUNT(*) FROM bid) AS bid, (SELECT COUNT(*) FROM auto_bid) AS auto_bid, (SELECT COUNT(*) FROM watchlist) AS watchlist, (SELECT COUNT(*) FROM settlement) AS settlement, (SELECT COUNT(*) FROM trade_review) AS trade_review, (SELECT COUNT(*) FROM auction_claim_token) AS auction_claim_token, (SELECT COUNT(*) FROM announcement) AS announcement, (SELECT COUNT(*) FROM notification) AS notification"
pnpm exec cf d1 raw 00000000-0000-4000-8000-000000000001 --local --sql "PRAGMA foreign_key_check"
pnpm exec cf d1 raw 00000000-0000-4000-8000-000000000001 --local \
  --sql "SELECT tbl_name, name FROM sqlite_master WHERE type = 'trigger' ORDER BY tbl_name, name"
```

- 行数が前後で変わらない。
- `PRAGMA foreign_key_check`が1行も返さない。
- 7つのトリガーがそろっている。

## D1の復旧

D1 Time Travelで、過去の時点へ戻します。
戻せる期間は、Workers Freeで7日、Workers Paidで30日です。[公式資料](https://developers.cloudflare.com/d1/reference/time-travel/)

戻す時点より後の精算の記録を失うと、引き落としが済んだオークションをもう一度精算します。
一部の行だけの問題なら、戻さずにその行を直します。

### 1. 処理を止める

空のD1につないだバージョンを一時的に配信し、API、Cron、`AuctionRoom`のアラームを、本物のD1から切り離します。
停止中のAPIは500を返します。

1. 今のバージョンのIDを控えます。再開するときに使います。
2. 空のD1を作ります。マイグレーションは適用しません。
3. 手元の`cloudflare.config.ts`の`databaseId`だけを空のD1のIDに替え、配信します。この変更はコミットしません。

```bash
MODE=production
pnpm exec cf workers deployments list --worker "$WORKER"
pnpm exec cf d1 create --name "markets-stopped-$MODE"
```

`databaseId`を替えてから、次を実行します。
最後のコマンドが`500`を返せば、止まっています。

```bash
pnpm run "build:$MODE"
pnpm exec cf deploy --prebuilt --mode "$MODE" --no-provision --durable-objects-code-update-mode immediate
curl -s -o /dev/null -w '%{http_code}\n' https://markets.freeism.app/api/auth/get-session
```

- `--durable-objects-code-update-mode immediate`を付けないと、動作中の`AuctionRoom`が、最大5分間、本物のD1を使い続けます。
- 停止中は`main`へpushしません。配信されると、処理が再開します。
- 停止は1日より十分短くします。Pointsの再送保証の1日を過ぎると、結果の分からない精算が`SETTLEMENT_FAILED`になります。その場合は[失敗した精算の手直し](#失敗した精算の手直し)で直します。
- stagingでは、先にPRプレビューを消します。プレビューも同じD1を使うためです。

DBの構造変更のために一時停止するときも、同じ方法で止めます。

### 2. 今の状態を控える

`SINCE`は、戻す時点（UTC）です。
控えには個人情報とトークンが入るため、リポジトリの外に置き、復旧が終わったら消します。

```bash
SINCE=2026-01-01T00:00:00Z
BACKUP_DIR="$HOME/markets-restore"
mkdir -p "$BACKUP_DIR" && chmod 700 "$BACKUP_DIR"
CHANGED="created_at >= unixepoch('$SINCE') * 1000 OR updated_at >= unixepoch('$SINCE') * 1000"
AUCTIONS="SELECT auction_id FROM settlement WHERE $CHANGED"
pnpm exec cf d1 query "$DATABASE_ID" --sql "SELECT * FROM settlement WHERE $CHANGED" > "$BACKUP_DIR/settlement.json"
pnpm exec cf d1 query "$DATABASE_ID" --sql "SELECT * FROM auction WHERE id IN ($AUCTIONS)" > "$BACKUP_DIR/auction.json"
pnpm exec cf d1 query "$DATABASE_ID" --sql "SELECT * FROM bid WHERE auction_id IN ($AUCTIONS)" > "$BACKUP_DIR/bid.json"
pnpm exec cf d1 query "$DATABASE_ID" --sql "SELECT * FROM user" > "$BACKUP_DIR/user.json"
pnpm exec cf d1 query "$DATABASE_ID" --sql "SELECT * FROM account" > "$BACKUP_DIR/account.json"
pnpm exec cf d1 time-travel get-bookmark "$DATABASE_ID" > "$BACKUP_DIR/bookmark-before.json"
```

各ファイルに行が入っていることを確かめます。
最後のブックマークは、復旧をやり直すときに使います。

### 3. 戻す

D1の今の内容を上書きします。
対象のD1のIDと時点を確かめてから実行します。

```bash
pnpm exec cf d1 time-travel restore "$DATABASE_ID" --timestamp "$SINCE"
pnpm exec cf d1 migrations apply "$DATABASE_ID" --dir src/backend/infrastructure/db/drizzle
```

表の構造も戻るため、戻した時点より後のマイグレーションを適用し直します。
再開するバージョンのコミットで実行します。

### 4. 控えを書き戻す

仕様の[DB更新と失敗時の対応](../specification/v0.2.1/details/all.ja.md#db更新と失敗時の対応)の順に書き戻すSQLを、控えから作って実行します。

```bash
mkdir "$BACKUP_DIR/sql"
jq -rn -f src/backend/scripts/restore-settlements.jq \
  --slurpfile user "$BACKUP_DIR/user.json" \
  --slurpfile account "$BACKUP_DIR/account.json" \
  --slurpfile auction "$BACKUP_DIR/auction.json" \
  --slurpfile bid "$BACKUP_DIR/bid.json" \
  --slurpfile settlement "$BACKUP_DIR/settlement.json" > "$BACKUP_DIR/sql/0000_restore.sql"
pnpm exec cf d1 migrations apply "$DATABASE_ID" --dir "$BACKUP_DIR/sql" --table restore_migrations
pnpm exec cf d1 query "$DATABASE_ID" --sql "DROP TABLE restore_migrations"
```

`restore_migrations`は、書き戻しを実行した記録だけを持つ一時的な表です。

### 5. 確かめて再開する

1. 控えで`SETTLED`だった精算が、D1でも`SETTLED`であることを確かめます。
2. 控えておいたバージョンへ戻し、疎通確認を実行します。

```bash
pnpm exec cf workers deployments create --worker "$WORKER" --strategy percentage \
  --versions '[{"version_id":"<控えたバージョンのID>","percentage":100}]' --durable-objects-code-update-mode immediate
SMOKE_BASE_URL=https://markets.freeism.app pnpm run test:smoke --project "$MODE"
```

3. 利用者に、もう一度ログインするようお知らせで伝えます。
4. `cloudflare.config.ts`を元に戻し、空のD1と`$BACKUP_DIR`を消します。

## 失敗した精算の手直し

対象は、結果が分からないまま期限に達して`SETTLEMENT_FAILED`になり、Pointsでは引き落としが済んでいた精算です。

1. オークションの精算を調べます。

```bash
pnpm exec cf d1 query "$DATABASE_ID" --sql "SELECT id, status, idempotency_key, sent_at, debited_at FROM settlement WHERE auction_id = '<オークションID>'"
```

2. 接続先のPointsの運営者に`idempotency_key`を伝え、引き落としが済んでいることと、その日時を確かめます。
   - 確かめられなければ、直しません。
3. 状態と日時（UTC）を書きます。

```bash
pnpm exec cf d1 query "$DATABASE_ID" --sql "UPDATE settlement SET status = 'SETTLED', updated_at = unixepoch() * 1000, debited_at = unixepoch('<引き落としの日時。例：2026-01-01T00:00:00Z>') * 1000 WHERE id = '<精算ID>' AND status = 'SETTLEMENT_FAILED'"
```

4. 手順1で直ったことを確かめ、連絡した人へ、精算の画面で落札証明を使えることを返信します。

## 鍵の更新

secretの登録は[secretの変更](./deployment.ja.md#secretの変更)に従います。
新しい鍵は`pnpm run --silent keys:generate`で作り、リポジトリの外のファイルへ書きます。

### `BETTER_AUTH_SECRETS`

1. 新しい鍵を先頭に足し、番号を1つ増やします。形は`2:<新しい鍵>,1:<前の鍵>`です。
2. 前の鍵は、90日後に外します。

### Pointsのクライアント認証の鍵

`POINTS_PROVIDER_KEYS`の`clientPrivateKeyJwk`だけを替えます。
`dpopPrivateKeyJwk`を替えると、すべての連携が使えなくなります。

1. 新旧の公開鍵を並べた`jwks`を、Pointsの`POST /api/auth/oauth2/client/rotate-keys`へ、今の鍵で署名した`client_assertion`と送ります。
2. `clientPrivateKeyJwk`を新しい鍵にしたsecretを登録します。
3. 新しい公開鍵だけの`jwks`を、新しい鍵で署名した`client_assertion`と送ります。

`client_assertion`の形は、仕様の[OAuthクライアントと鍵](../specification/v0.2.1/details/all.ja.md#oauthクライアントと鍵)にあります。

### Accountsのクライアント認証の鍵

1. Accountsの設定画面の「開発者向け」で、新旧の公開鍵を並べて登録します。
2. `ACCOUNTS_PROVIDER_KEYS`の`clientPrivateKeyJwk`を新しい鍵にして登録します。
3. Accountsから古い公開鍵を外します。

### PointsのDPoPの鍵が漏れたとき

1. `POINTS_PROVIDER_KEYS`の`dpopPrivateKeyJwk`を新しい鍵にして登録します。
2. その接続先のトークンを消します。

```bash
pnpm exec cf d1 query "$DATABASE_ID" --sql "UPDATE account SET access_token = NULL, refresh_token = NULL WHERE provider_id = 'points-freeism'"
```

3. 自動の通知は送られないため、お知らせで再認可を案内します。
