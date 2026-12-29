# 配信の手順

運営者が、共有テスト環境（staging）と本番（production）を用意し、配信・確認・切り戻しをするための手順です。
要件は仕様の[デプロイ設定](../specification/v0.2.1/details/all.ja.md#デプロイ設定)に従います。

- [最初の配信の準備](#最初の配信の準備)
- [最初の配信](#最初の配信)
- [ふだんの配信](#ふだんの配信)
- [切り戻し](#切り戻し)

コマンドは、断りがなければ`projects/markets-web-app`で、zshで実行します。
stagingを先に終え、確認できてから同じ手順を本番で行います。
`jq`・`openssl`・GitHub CLIの`gh`を使います。
同じ環境のPointsとAccountsを、先に配信しておきます。

| 項目               | staging                               | 本番                          |
| ------------------ | ------------------------------------- | ----------------------------- |
| `MODE`             | `staging`                             | `production`                  |
| Worker             | `markets-worker-staging`              | `markets-worker-production`   |
| URL                | `https://staging.markets.freeism.app` | `https://markets.freeism.app` |
| GitHub Environment | `web-app-staging`                     | `web-app-production`          |

手順の中で、環境と秘密の値の置き場所を次の変数で指定します。
置き場所は、リポジトリの外にします。

```bash
MODE=staging
WORKER="markets-worker-$MODE"
SECRETS_DIR="$HOME/markets-secrets/$MODE"
```

## 最初の配信の準備

### 1. CloudflareのアカウントとD1

1. `cf`でログインし、`cloudflare.config.ts`の`accountId`を、使うアカウントのIDに替えます。
2. D1を環境ごとに作り、出力のIDを`cloudflare.config.ts`の`databaseId`に書きます。

```bash
pnpm install
pnpm exec cf auth login
pnpm exec cf d1 create --name "markets-v0-2-1-$MODE" --primary-location-hint apac
```

### 2. 鍵

PointsとAccountsへ登録する鍵を、環境ごとに作ります。

```bash
mkdir -p "$SECRETS_DIR" && chmod 700 "$SECRETS_DIR"
pnpm run --silent keys:generate > "$SECRETS_DIR/points-keys.json"
pnpm run --silent keys:generate > "$SECRETS_DIR/accounts-keys.json"
```

接続先へ登録するのは公開鍵だけです。

```bash
jq '.publicJwks' "$SECRETS_DIR/points-keys.json"
jq '.publicJwks' "$SECRETS_DIR/accounts-keys.json"
```

### 3. OAuthクライアントの登録

`<URL>`は、上の表の環境ごとのURLです。

| 登録先                                                    | リダイレクトURL                          | 控える値                 |
| --------------------------------------------------------- | ---------------------------------------- | ------------------------ |
| 同じ環境のPointsの`/settings/developer`                   | `<URL>/api/auth/callback/points-freeism` | Client ID                |
| 同じ環境のAccountsの設定画面の「開発者向け」              | `<URL>/api/auth/callback/accounts`       | Client ID                |
| Google CloudのOAuthクライアント（ウェブアプリケーション） | `<URL>/api/auth/callback/google`         | Client IDとClient secret |
| GitHubのOAuthアプリ                                       | `<URL>/api/auth/callback/github`         | Client IDとClient secret |

- PointsとAccountsには、手順2の公開鍵も登録します。
- PointsとAccountsのClient IDは、`cloudflare.config.ts`の`pointsProviders`の`clientId`と、`accountsClientId`に書きます。
- GoogleとGitHubは、本番とstagingで別に登録します。
- stagingのGoogleとGitHubには、`http://localhost:3001`の同じ経路も登録します。PRプレビューはstagingの登録を使います。

### 4. secretのファイル

GoogleとGitHubの値を、コマンドの履歴に残さずに読み込みます。

```bash
read -r "GOOGLE_CLIENT_ID?Google client ID: "
read -rs "GOOGLE_CLIENT_SECRET?Google client secret: "
read -r "GITHUB_CLIENT_ID?GitHub client ID: "
read -rs "GITHUB_CLIENT_SECRET?GitHub client secret: "
export GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET
```

ほかの値と合わせて、1つのファイルにします。

```bash
AUTH_SECRET="$(openssl rand -base64 48)" CLAIM_KEY="$(openssl rand -base64 32)" jq -n \
  --slurpfile points "$SECRETS_DIR/points-keys.json" \
  --slurpfile accounts "$SECRETS_DIR/accounts-keys.json" \
  '{
    BETTER_AUTH_SECRETS: "1:\(env.AUTH_SECRET)",
    POINTS_PROVIDER_KEYS: ({freeism: $points[0].privateKeys} | tojson),
    ACCOUNTS_PROVIDER_KEYS: ($accounts[0].privateKeys | tojson),
    CLAIM_TOKEN_HMAC_KEY: env.CLAIM_KEY,
    GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET,
    GITHUB_CLIENT_ID: env.GITHUB_CLIENT_ID,
    GITHUB_CLIENT_SECRET: env.GITHUB_CLIENT_SECRET
  }' > "$SECRETS_DIR/secrets.json"
unset GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET
```

stagingだけは、画面のBASIC認証の値を足します。

```bash
read -r "BASIC_AUTH_USERNAME?Basic auth username: "
read -rs "BASIC_AUTH_PASSWORD?Basic auth password: "
export BASIC_AUTH_USERNAME BASIC_AUTH_PASSWORD
jq '. + {BASIC_AUTH_USERNAME: env.BASIC_AUTH_USERNAME, BASIC_AUTH_PASSWORD: env.BASIC_AUTH_PASSWORD}' \
  "$SECRETS_DIR/secrets.json" > "$SECRETS_DIR/secrets-with-basic-auth.json"
mv "$SECRETS_DIR/secrets-with-basic-auth.json" "$SECRETS_DIR/secrets.json"
unset BASIC_AUTH_USERNAME BASIC_AUTH_PASSWORD
```

- BASIC認証の値が環境変数やプロジェクトの`.env.*`に残っていると、ビルドの静的生成が`401`で失敗します。
- 登録がすべて終わったら、値をパスワードマネージャーなどへ移し、フォルダを消します。

### 5. HTTPS

Workerのドメインは、配信のときに`cloudflare.config.ts`の`domains`から設定されます。
`freeism.app`のzoneで「Always Use HTTPS」を有効にします。

```bash
pnpm exec cf zones settings edit always_use_https --zone freeism.app --body '{"value":"on"}'
```

この設定は、stagingと本番だけでなく、zoneのすべてのサブドメインに効きます。
HTTPのまま使うサブドメインがないことを、先に確かめます。

### 6. アクセス解析

CloudflareのWeb Analyticsは、zoneのすべてのサブドメインの画面へスクリプトを差し込みます。
MarketsのCSPはこのスクリプトを止め、ブラウザのエラーになって本番の疎通確認が失敗するため、Configuration Rulesで本番のホストだけ`disable_rum`を有効にします。

```bash
pnpm exec cf rulesets entrypoint get http_config_settings --zone freeism.app
```

出力のルールの`expression`に`markets.freeism.app`があり、`disable_rum`が`true`であることを確かめます。

### 7. GitHub

1. SettingsのEnvironmentsに、`web-app-staging`と`web-app-production`があることを確かめます。
   - `web-app-production`から配信できるブランチは、`main`だけにします。
2. 環境ごとのAPI Tokenを、CloudflareのダッシュボードのAPI Tokensで作ります。
   - 対象は、使うアカウントと`freeism.app`のzoneだけにします。
   - Workerの配信、D1の更新、Workerのドメインの設定ができる権限にします。
   - 権限が足りるかは、最初の自動配信で確かめます。
3. Tokenを、環境ごとのsecretに登録します。値は入力欄に貼り付けます。
   - 2つのEnvironmentはPointsの配信でも使います。登録済みのTokenを替えるときは、Pointsの配信に必要な権限も含めます。

```bash
gh secret set CLOUDFLARE_API_TOKEN --env web-app-staging
gh secret set CLOUDFLARE_API_TOKEN --env web-app-production
```

4. SettingsのRulesで、`main`を保護します。
   - PRを必須にし、必須の承認は0人とします。
   - 必須検査に`Markets required`を登録し、最新の`main`との一致を求めます。この検査は、Marketsに関係しないPRでも成功を返します。
   - 強制pushと削除を禁止し、迂回できる人を置きません。

### 8. 規約とプライバシーポリシー

`src/frontend/content/`の`terms.ja.md`・`terms.en.md`・`privacy.ja.md`・`privacy.en.md`にある仮の値を、正式公開の前に実際の値へ替えます。
残っていると、ビルドで警告が出ます。

- `privacy@example.invalid`：問い合わせ先のメールアドレス
- `YYYY-MM-DD`：日付

### 9. 障害の通知

Cloudflareの障害をメールで受け取る通知を、アカウントに1つ作ります。
同じコマンドをもう一度実行すると通知が増えるため、先に一覧で確かめます。

```bash
pnpm exec cf alerting policies list
```

`incident_alert`の通知がなければ作ります。

```bash
read -r "OPS_ALERT_EMAIL?Alert email: "
pnpm exec cf alerting policies create --body "$(jq -n --arg email "$OPS_ALERT_EMAIL" '{
  name: "Cloudflare incident",
  alert_type: "incident_alert",
  enabled: true,
  filters: {affected_components: ["57srcl8zcn7c", "z0yd3sxqjqdm", "bty1yz6dhh0v"]},
  mechanisms: {email: [{id: $email}]}
}')"
```

`affected_components`は、Cloudflareのステータスページの部品のIDです。
上の値は、順にWorkers、D1、Durable Objectsを指します。
IDは次のコマンドで確かめます。

```bash
curl -s https://www.cloudflarestatus.com/api/v2/components.json | jq -r '.components[] | "\(.id) \(.name)"'
```

### 10. 大量アクセスの制限

1つのIPから10秒間に200回を超える要求が来たら、そのIPをWorkerの手前で10秒間止めます。
WAFのRate limiting ruleを、`freeism.app`のzoneに1つ置きます。
stagingと本番だけでなく、zoneのすべてのサブドメインに効きます。

今の設定は、次のコマンドで確かめます。

```bash
pnpm exec cf rulesets entrypoint get http_ratelimit --zone freeism.app
```

ルールがなければ設定します。
このコマンドは、zoneのRate limiting ruleをすべて置き換えます。

```bash
pnpm exec cf rulesets entrypoint replace http_ratelimit --zone freeism.app --body '{"rules":[{"description":"IPごとの大量アクセスを止める","expression":"starts_with(http.request.uri.path, \"/\")","action":"block","ratelimit":{"characteristics":["cf.colo.id","ip.src"],"period":10,"requests_per_period":200,"mitigation_timeout":10}}]}'
```

## 最初の配信

Workerがまだない環境は、運営者が手元から1回だけ配信します。
その環境へ自動配信するブランチへpushする前に行います。

### 1. ビルドと確認

```bash
pnpm run "build:$MODE"
grep -oE '"[^"]+":"UNSET"' .cloudflare/output/v1/config.json .cloudflare/output/v1/workers/default/worker.config.json
jq '{name, domains, databaseId: .env.DB.id, origin: .env.APP_ORIGIN.value}' .cloudflare/output/v1/workers/default/worker.config.json
```

`grep`が何も出さず、`jq`の出力が対象の環境と一致することを確かめます。

### 2. DBとWorker

```bash
DATABASE_ID="$(jq -er '.env.DB.id' .cloudflare/output/v1/workers/default/worker.config.json)"
pnpm exec cf d1 migrations apply "$DATABASE_ID" --dir src/backend/infrastructure/db/drizzle
pnpm exec cf deploy --prebuilt --mode "$MODE" --no-provision --secrets-file "$SECRETS_DIR/secrets.json"
```

2回目からは、登録済みのsecretが保持されるため、`--secrets-file`は要りません。

### 3. プレビュー共通のsecret（stagingだけ）

PRプレビューは、staging本体のsecretを引き継ぎません。
stagingと同じ値を、プレビュー共通の設定へ登録します。
`wrangler`は`cf`とログイン情報を共有しないため、先に`freeism`という名前でログインします。

```bash
pnpm exec wrangler auth create freeism
pnpm exec wrangler preview base-config secret bulk "$SECRETS_DIR/secrets.json" --worker-name markets-worker-staging --profile freeism
pnpm exec wrangler preview base-config secret list --worker-name markets-worker-staging --profile freeism
```

- 登録済みのsecretの値は、Cloudflareから読み出せません。`secrets.json`に[secretのファイル](#4-secretのファイル)の10項目がそろっていることを、先に確かめます。
- プレビューは、作成したときの共通の設定を受け取ります。登録の前に作ったプレビューは、[削除](#ふだんの配信)してから、PRのワークフローをもう一度実行します。

### 4. 疎通確認

配信した環境の行を実行します。

```bash
SMOKE_BASE_URL=https://staging.markets.freeism.app pnpm run test:smoke --project staging
SMOKE_BASE_URL=https://markets.freeism.app pnpm run test:smoke --project production
```

### 5. 最初の管理者

1. 管理者にする人が、配信先の画面でログインします。
2. 新しい利用者の一覧から、本人の利用者IDを確かめます。
3. 役割を書き、本人が画面を読み込み直します。

```bash
pnpm exec cf d1 query "$DATABASE_ID" --sql "SELECT id, name, created_at FROM user ORDER BY created_at DESC LIMIT 5"
pnpm exec cf d1 query "$DATABASE_ID" --sql "UPDATE user SET role = 'appAdmin' WHERE id = '<利用者ID>'"
```

2人目からは、`/admin/users`で追加します。

### 6. 画面の確認

仕様の[実環境での確認](../specification/v0.2.1/details/all.ja.md#実環境での確認)のうち、自動で確かめない次の項目を確認します。

- GoogleとGitHubのログインと、ログイン手段の追加
- PointsとAccountsの連携
- 出品、入札、終了、精算、落札証明
- `requestId`でのログの照合と、ログに秘密の値がないこと
- 重い処理のCPU時間（stagingだけ）
- PRプレビューの作成、更新、削除と、プレビューからのログイン
- secretを1つ替えた後の、`test/*`へのpushによる配信（stagingだけ）
  - secretの変更や切り戻しの後の配信を、`cf deploy`が競合とみなして止めないかを確かめます。

### 7. 変更のコミット

`cloudflare.config.ts`の変更をコミットします。
コミットしないと、次の自動配信が`UNSET`の検査で止まります。

## ふだんの配信

| きっかけ         | ワークフロー         | 内容                                                             |
| ---------------- | -------------------- | ---------------------------------------------------------------- |
| PRの作成・更新   | `markets-pr.yml`     | 検査し、プレビューを配信してURLをコメントする                    |
| PRを閉じる       | `markets-pr.yml`     | プレビューを削除する                                             |
| `test/*`へのpush | `markets-deploy.yml` | 検査し、stagingへ配信する                                        |
| `main`へのpush   | `markets-deploy.yml` | 検査し、本番へ配信する。疎通確認に失敗したら前のバージョンへ戻す |

- forkのPRは、検査だけを行います。
- PRがD1のマイグレーションを含む場合は、先に`test/*`へ配信し、共有のD1を更新します。
- プレビューを一度も配信できなかったPRを閉じると、削除のジョブが失敗します。対応は要りません。
- コンフリクトのあるPRか、Marketsの変更をすべて取り消したPRを閉じると、プレビューが残ります。次のコマンドで消します。

```bash
pnpm exec cf previews delete "markets-pr-<PR番号>" --worker markets-worker-staging --force
```

### secretの変更

替えるsecretを1つずつ登録します。
値は、表示された入力欄に貼り付けます。

```bash
pnpm exec cf workers secrets update <名前> --worker "$WORKER"
```

stagingの値を替えたら、プレビュー共通の設定と、開いているPRのプレビューも同じ値にします。

```bash
pnpm exec wrangler preview base-config secret put <名前> --worker-name markets-worker-staging
pnpm exec wrangler preview secret put <名前> --name markets-pr-<PR番号> --worker-name markets-worker-staging
```

## 切り戻し

本番の疎通確認に失敗すると、GitHub Actionsが、配信前のバージョンへ自動で戻します。
後から問題に気づいたときは、手で戻します。

```bash
pnpm exec cf workers deployments list --worker markets-worker-production
pnpm exec cf workers deployments create --worker markets-worker-production \
  --strategy percentage --versions '[{"version_id":"<戻すバージョンのID>","percentage":100}]'
SMOKE_BASE_URL=https://markets.freeism.app pnpm run test:smoke --project production
```

- 一覧の先頭が、今の配信です。
- Workerを戻しても、D1は戻りません。戻したバージョンが、今のD1で動くことを確かめます。
- D1も戻す場合は、[D1の復旧](./maintenance.ja.md#d1の復旧)に従います。
- 戻すバージョンより後にsecretを替えていると、切り戻しが拒否されます。`--bypass-deployment-checks`を付けて戻し、替えたsecretを登録し直します。
- 次に`main`へpushすると、その内容で配信されます。先に原因の変更を直すか取り消します。
