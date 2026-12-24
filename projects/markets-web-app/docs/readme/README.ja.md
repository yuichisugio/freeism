# Freeism Markets

Freeism Pointsの評価軸ポイントを使うオークションのWebアプリです。
出品、入札、即時購入、精算、落札証明を扱い、残高と評価軸はPointsが管理します。

## 構成

- 1つのCloudflare Workerで、画面の静的ファイルとAPIを配信します。
- データはD1、オークションごとの進行と配信はDurable Objectの`AuctionRoom`、5分ごとの補完はCronが担います。
- 画面はTanStack Start、APIはHono、認証はBetter Auth、DBの操作はDrizzleで作ります。

| 場所                   | 内容                                    |
| ---------------------- | --------------------------------------- |
| `src/frontend/`        | 画面                                    |
| `src/backend/`         | API、処理手順、計算ルール、外部との接続 |
| `src/shared/`          | 共通の型と計算、配信の補助、E2E         |
| `cloudflare.config.ts` | 環境ごとのWorkerの構成                  |

詳しくは、仕様の[フォルダ構成](../specification/v0.2.1/details/all.ja.md#フォルダ構成)と[デプロイ設定](../specification/v0.2.1/details/all.ja.md#デプロイ設定)を参照してください。

## 手元で動かす

Node.jsは`.node-version`、pnpmはリポジトリ直下の`package.json`のバージョンを使います。
コマンドは`projects/markets-web-app`で実行します。

```bash
pnpm install
pnpm run openapi:generate
pnpm run types:worker
pnpm run db:migrate:local
pnpm run dev:sample
```

`http://localhost:3001`で、見本データと偽のPoints・Accounts・ログイン先につないだアプリが動きます。
見本データを入れ直すときは`pnpm run dev:sample --reset`を実行します。

実際のPoints・Accountsにつなぐときは、次の準備をしてから`pnpm run dev`を実行します。

1. [`.env.example`](../../.env.example)を`.env.local`へ複製し、値を設定します。
2. 接続先へOAuthクライアントを登録し、Client IDを`cloudflare.config.ts`の`development`に書きます。

## 検査

| コマンド                    | 内容                                                              |
| --------------------------- | ----------------------------------------------------------------- |
| `pnpm run check`            | 書式、静的解析、型                                                |
| `pnpm run knip`             | 使っていないファイル、export、依存                                |
| `pnpm run test`             | 計算、画面、Workers内の単体テスト                                 |
| `pnpm run test:contract`    | PointsのOpenAPIとの契約テスト                                     |
| `pnpm run test:integration` | ビルドした成果物の結合テスト                                      |
| `pnpm run test:e2e`         | ビルドした成果物のE2E。インストール済みのGoogle Chromeを使う      |
| `pnpm run test:smoke`       | 配信後の疎通確認。`SMOKE_BASE_URL`と`--project`で配信先を指定する |

E2Eは`localhost:3000`〜`3003`を使うため、開発サーバーを止めてから実行します。

## 生成

| コマンド                     | 使うとき                                            |
| ---------------------------- | --------------------------------------------------- |
| `pnpm run types:worker`      | `cloudflare.config.ts`を変えたとき                  |
| `pnpm run db:generate`       | `src/backend/infrastructure/db/schema/`を変えたとき |
| `pnpm run auth:generate`     | Better Authの設定を変えたとき                       |
| `pnpm run licenses:generate` | 依存を変えたとき                                    |

## 配信

`test/*`へのpushで共有テスト環境へ、`main`へのpushで本番へ、検査の後に自動で配信します。
PRには、検査の後にプレビューを配信し、URLをコメントします。
最初の配信の準備と切り戻しは[配信の手順](../operations/deployment.ja.md)、復旧や監視は[保守の手順](../operations/maintenance.ja.md)を参照してください。
