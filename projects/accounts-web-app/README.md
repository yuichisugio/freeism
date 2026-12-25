# accounts-web-app

外部アカウントの所有権証明、Accountsユーザーとの紐付け、公開先ごとの情報提供を管理するサービスです。

- [v0.1仕様](./docs/specification/v0.1/main.ja.md)
- [v0.2仕様](./docs/specification/v0.2/main.ja.md)
- [URL登録・検証仕様](./docs/specification/v0.1/verify-url.ja.md)
- [デザインシステム](./docs/specification/v0.1/design-system/design-system.ja.md)
- [v0.1実装計画](./docs/implementation-plan/v0.1.md)

## 開発

リポジトリのルートで`pnpm install`を実行してから、このディレクトリで次のscriptを使う。

| script | 内容 |
| --- | --- |
| `pnpm dev` | Vite Plusで画面とWorkerを起動する |
| `pnpm build`・`build:staging`・`build:production` | ローカル・staging・productionの設定で、画面を事前生成し、Workerとassetsを`.cloudflare/output`へビルドする。生成した`workers/default/assets/index.html`にトップページの内容（`<main>`）が入り、ほかの画面の`help.html`などは`<body>`に画面の中身が無いことを確認する |
| `pnpm preview` | ビルド結果をローカルのWorkers環境で確認する |
| `pnpm typecheck` | Bindings型を生成し、型検査を実行する |
| `pnpm lint` | Vite Plusのlintを実行する |
| `pnpm test` | 単体テスト（Node.js）とWorkers結合テストを実行する。`test:unit`・`test:worker`で個別に実行できる |
| `pnpm db:generate` | Drizzleのschemaからmigrationを生成する |
| `pnpm db:migrate:local` | ローカルのD1へ、未適用のmigrationを適用する |
| `pnpm auth:generate` | Better AuthのCLIで認証の標準schemaを`src/backend/db/schema/auth.ts`へ生成する。認証の設定・プラグインを変更したら実行し、続けて`pnpm db:generate`でmigrationを作る |

ローカルの秘密値は`.env.example`を`.env.local`へ複製して設定する。
ローカルのD1は`pnpm db:migrate:local`でmigrationを適用する。

## 環境変数

変数は`cloudflare.config.ts`、秘密値はローカルでは`.env.local`、デプロイ先では`pnpm exec cf workers secrets update <NAME> --worker <WORKER>`で設定する。
`<WORKER>`は、stagingが`accounts-worker-staging`、productionが`accounts-worker-production`である。
値は、コマンドの後に表示される入力欄へ入力する。

| 名前 | 種類 | 内容 |
| --- | --- | --- |
| `APP_ENV` | 変数 | `local`・`staging`・`production` |
| `ACCOUNTS_ORIGIN` | 変数 | 公開origin。公開プロフィールURL・JWTの`iss`・OAuthのcallbackに使う |
| `PREVIEW_HOST_PATTERN` | 変数 | staging・PreviewでPreviewのhostに一致させるパターン。アカウントのworkers.devサブドメインを含む |
| `BETTER_AUTH_SECRETS` | 秘密値 | cookie・OAuth token暗号化のversioned secrets。形式は[認証の秘密値の切り替え](#認証の秘密値の切り替え)を参照 |
| `GOOGLE_CLIENT_ID`・`GOOGLE_CLIENT_SECRET` | 秘密値 | Google OAuthのクライアント |
| `GITHUB_CLIENT_ID`・`GITHUB_CLIENT_SECRET` | 秘密値 | GitHub OAuthのクライアント |
| `ORCID_CLIENT_ID`・`ORCID_CLIENT_SECRET` | 秘密値 | ORCID（Generic OAuth）のクライアント |
| `BASIC_AUTH_USERNAME`・`BASIC_AUTH_PASSWORD` | 秘密値 | staging・Previewの画面のBasic認証。デプロイ先だけに登録し、ローカルとCIのビルドでは空にする |

各ProviderのOAuthアプリには、callback URLとして`{ACCOUNTS_ORIGIN}/api/auth/callback/google`・`/github`・`/orcid`を登録する。ローカル開発では、ローカル用のOAuthアプリに`http://localhost:5173/api/auth/callback/...`を登録する。Previewからのログインは、OAuth Proxyがstagingのcallbackを経由して戻す。「アカウント連携」画面からの追加連携はOAuth Proxyを経由しないため、stagingで確認する。

## stagingでの確認

1. `pnpm exec cf d1 create --name accounts-staging`でDBを作成し、`cloudflare.config.ts`の`staging`の`databaseId`をそのIDにする。`PREVIEW_HOST_PATTERN`はアカウントのworkers.devサブドメインに合わせる。
2. [環境変数](#環境変数)の秘密値を`accounts-worker-staging`へ登録する。
3. `pnpm exec cf d1 migrations apply <DATABASE_ID> --dir migrations`でmigrationを適用する。
4. `pnpm build:staging`でビルドし、`pnpm exec cf deploy --prebuilt --mode staging --no-provision`でデプロイする。
5. `https://staging.accounts.freeism.app`でBasic認証を通して画面を開き、Google・GitHub・ORCIDのログイン、URLの検証、公開プロフィール（Basic認証なし）、OAuthクライアントの登録と`/api/v1/*`の呼出しを確認する。
6. PRのPreviewは、同じビルドの後に`pnpm exec cf workers versions create --prebuilt --mode staging --preview-alias accounts-pr-{PR番号}`で更新する。staging WorkerのVersion URLでPRごとのコード・画面を確認し、D1と実行時のSecretはstagingと共有する。Previewではログインを確認し、追加連携はstagingで確認する。

既存staging WorkerでVersion URLを初めて有効にする場合は、stagingのビルド後に`pnpm exec cf workers triggers deploy --prebuilt --mode staging`で`previewUrls`とcustom domainの設定を反映する。

本番は画面・JS・CSSをWorkerを通さずassetsから返すため、セキュリティヘッダーは`public/_headers`で付ける。値は`src/backend/app.ts`の`secureHeaders()`と合わせる。

## CI/CD

[Accounts CI/CD](../../.github/workflows/accounts-ci.yml)は、Accountsと依存設定の変更時にlint・型検査・単体テスト・Workers結合テスト・ビルドを実行する。
配信先とPreviewの運用方針は[v0.1仕様の提供技術要件](./docs/specification/v0.1/main.ja.md#提供技術要件)を参照する。

| 起動条件 | 検証成功後の配信先 | GitHub Environment |
| --- | --- | --- |
| 同じリポジトリ内のPR作成・更新・再開 | staging WorkerのVersion URL（alias: `accounts-pr-{PR番号}`） | `web-app-staging` |
| forkからのPR作成・更新・再開 | 検証まで | — |
| `test/*`へのpush | staging | `web-app-staging` |
| `main`へのpush | production | `web-app-production` |

各GitHub Environmentに`CLOUDFLARE_ACCOUNT_ID`と`CLOUDFLARE_API_TOKEN`を登録する。`CLOUDFLARE_API_TOKEN`には、Workerの配信に加えてD1の編集権限を付ける。
実行時のSecretは環境ごとのWorkerへ登録する。PRのversion uploadではstagingに登録済みのSecretを引き継ぐ。
PRの配信後はVersion URLの`/healthz`が200、画面がBasic認証の401を返すことを検証し、URLをGitHub Actionsの実行サマリーに表示する。
D1の未適用のmigrationは、stagingとproductionへのpushでWorkerを配信する直前に、CIが適用する。適用に失敗した場合は配信しない。
PRのPreviewはstagingのD1を共有し、PRではmigrationを適用しない。migrationを含むPRをPreviewで確認する場合は、先に[stagingでの確認](#stagingでの確認)の手順でstagingのD1へ適用する。

## 認証の秘密値の切り替え

`BETTER_AUTH_SECRETS`は`<version>:<secret>`をカンマ区切りで並べ、先頭のcurrentで暗号化し、残りを復号に使う。

1. 新しいversionを先頭に加えた値（例: `2:新しい値,1:古い値`）を`pnpm exec cf workers secrets update BETTER_AUTH_SECRETS --worker <WORKER>`で登録する。
2. 旧versionで暗号化したOAuth tokenは、次回のログイン・token更新でcurrent versionへ保存し直される。
3. 旧versionを値から外すと、そのversionのままのtokenは復号できなくなる。外した後にtokenが必要になった外部アカウントは再連携で保存し直す。

## 運営者（appAdmin）の任命

運営者画面は設けないため、最初の`appAdmin`はOAuthでログインして作成したユーザーの`user.role`をD1で設定して任命する。AccountsユーザーIDは「アカウント連携」画面の公開プロフィールURLの末尾で確認する。

```sh
pnpm exec cf d1 query e9a7937a-85fb-44ec-bc19-d746972522a8 \
  --sql "UPDATE \"user\" SET role = 'appAdmin' WHERE id = 'ausr_...';"
```

任命後に再ログインし、ログイン中のブラウザーからBetter AuthのAdmin API（`/api/auth/admin/list-users`・`get-user`・`ban-user`・`unban-user`）を呼ぶ。`appAdmin`はこの4つだけを実行できる。ban・unbanが成功すると、対象ユーザーが登録したOAuthクライアントは自動で無効化・再開され、公開プロフィールのキャッシュは自動でpurgeされる。ban・unbanの応答が失敗した場合は、同じ操作を再実行する。

## 運用時の対処

### 退会が途中で失敗した場合

退会は標準の`deleteUser`でセッション・`account`・`user`の順に削除し、D1のtransactionを使わない。途中で失敗すると、ログイン手段の無い`user`行が残り、本人は退会を再実行できない。監査ログに`"event":"user_withdrawn","outcome":"failure"`が残り、本人からの問い合わせなどで対象のAccountsユーザーIDを確認できた場合は、`user`行を削除する。独自表と登録OAuthクライアントはCASCADEで同時に削除され、公開プロフィールのキャッシュは最長1日で失効する。

```sh
pnpm exec cf d1 query e9a7937a-85fb-44ec-bc19-d746972522a8 \
  --sql "DELETE FROM \"user\" WHERE id = 'ausr_...';"
```

### 資源APIのresource設定を変える場合

OAuth Providerは、`oauthProvider.resources`の設定を`resourceSeedMode`の既定（`insertOnly`）で`oauth_resource`へ初回だけ保存し、既存の行は設定を変えても更新しない。DPoPの必須化などresourceの方針を変える場合は、デプロイ後に対象環境の`oauth_resource`の行を新しい設定に合わせて更新するか、一時的に`resourceSeedMode: "merge"`でデプロイして反映させてから既定に戻す。
