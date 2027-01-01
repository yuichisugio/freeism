# サイト

スクリプトの計算方法、結果の例、使い方を見せるサイトです。

| 観点       | 内容                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------- |
| なぜ       | 貢献を点にする方法を、数字を動かして確かめられるようにするため                                     |
| 誰が       | 見るのは、貢献を評価したい人。配信するのは、運営者                                                 |
| 何を       | `script.json`の種類が`score`のスクリプト                                                           |
| いつ       | 評価を足したとき、式や説明を変えたとき                                                             |
| どこで     | 確認用は`staging.contrib.freeism.app`、本番は`contrib.freeism.app`                                 |
| どうやって | Astroで静的なファイルにし、Cloudflare Workersで配信する                                            |

載せる内容の決まりは、[仕様書](../docs/specification/v0.3/main.ja.md#サイト)に書いています。

## 必要なもの

- Node.js 26.15.1とpnpm 12.31.0
- `jq`（stagingのユーザー名とパスワードを登録するとき）

リポジトリの一番上で`pnpm install --frozen-lockfile`を動かしてから、`projects/find-contrib`へ移ります。
以下のコマンドは、すべて`projects/find-contrib`で動かします。

## 手元で見る

```shell
pnpm site:dev
```

配信するファイルは、`pnpm site:build`で`site/dist/`に作ります。

## 配信する

Cloudflareにログインします。
`--mode`は設定ファイルを読むための指定で、ログインはstagingと本番で共通です。
許可する画面で、Workersの権限が含まれていることを確かめます。

```shell
pnpm exec cf auth login --mode staging
```

stagingは、Basic認証を通した人だけが見られます。
初めて配信するときと、ユーザー名かパスワードを変えるときは、値をファイルに入れて渡します。

```shell
SECRETS=$(mktemp)
read -r "BASIC_AUTH_USERNAME?Basic auth username: "
read -rs "BASIC_AUTH_PASSWORD?Basic auth password: "
export BASIC_AUTH_USERNAME BASIC_AUTH_PASSWORD
jq -n '{BASIC_AUTH_USERNAME: env.BASIC_AUTH_USERNAME, BASIC_AUTH_PASSWORD: env.BASIC_AUTH_PASSWORD}' > "$SECRETS"
unset BASIC_AUTH_USERNAME BASIC_AUTH_PASSWORD
pnpm site:deploy:staging --secrets-file "$SECRETS"
rm "$SECRETS"
```

登録した値は次の配信でも保たれるので、普段は次のコマンドだけで配信します。

```shell
pnpm site:deploy:staging
# stagingの表示を確かめる。
pnpm site:deploy:production
```
