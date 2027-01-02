# find-contrib

[English](docs/README.en.md) | 日本語（本ページ）

貢献を見つけ、貢献度を算出するツールをまとめたプロジェクト。

## 仕様

| 版   | 内容                                                                | 文書                                                                                                                            |
| ---- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| v0.1 | 1つのOSSの依存関係と貢献度を調べるCLI                               | [貢献の発見](docs/specification/v0.1/find.ja.md)、[貢献度の算出](docs/specification/v0.1/calc.ja.md)                            |
| v0.2 | スクリプト集とサイト、主要なOSSの貢献者を網羅的に評価するランキング | [スクリプト集とサイト](docs/specification/v0.2/scripts-and-site.ja.md)、[OSS貢献ランキング](docs/specification/v0.2/main.ja.md) |
| v0.3 | サービスのデータをSQLiteに集め、人の貢献とライブラリを採点するCLI   | [貢献のデータベースと共通の採点](docs/specification/v0.3/main.ja.md)                                                            |

## フォルダ構造

`src/infra/`が取得し、`src/calc-contrib/`が点を付ける。
`src/infra/`と`src/calc-contrib/`の中のフォルダ1つを、1つの取得か評価とする。

| フォルダ                                 | 役割                                             | 状態                                                                                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/infra/`                             | サービスのデータを取得してSQLiteに保存する       | Zenn、Qiita、dev.toの記事と、そのはてなブックマークの件数、Stack Overflow、Open Collective、Chromeウェブストア、GitHub、GitHub Sponsors、13のパッケージの管理ツール、OpenAlexに対応   |
| `src/calc-contrib/`                      | 取得したデータから貢献度を算出する               | GitHubでの19種類の活動、脆弱性の報告、翻訳、GitHub Sponsorsの支援、Zenn、Qiita、dev.toの記事、Stack Overflowの回答、Open Collectiveの寄付と管理者、Chrome拡張機能の評価と、合算に対応 |
| `src/calc-contrib/library-score/`        | ライブラリそのものに点を付ける                   | 13のパッケージの管理ツールとGitHubのスター数に対応                                                                                                                                    |
| `src/calc-contrib/library-distribution/` | ライブラリの点を、依存しているライブラリへ分ける | GitHubの依存関係の一覧に対応。重みをJSONで変えられる                                                                                                                                  |
| `src/calc-contrib/paper-openalex/`       | 世界中の論文の影響度を、引用から出す             | OpenAlexの公開スナップショットの全件に対応                                                                                                                                            |
| `src/calc-contrib/service-score/`        | 世界のサービスの利用者数と点を出す               | 100万位まで対応。公表された数のない利用者数は、順位からの推定                                                                                                                         |
| `site/`                                  | スクリプトの計算方法と結果の例を見せるサイト     | 人の11の評価と、ライブラリの2つの計算を載せる                                                                                                                                         |

`src/calc-contrib/`の、人の11の評価とライブラリの2つの計算は、各フォルダの`script.json`に、名前、評価軸、必要な道具、手順、式の要約を書く。

## 前提条件

- Node.js 22.23以上
- `gh`。`gh auth login`で認証しておく。

スクリプトごとの追加の条件は、各フォルダの`document.md`に書く。

## 使い方

指定したOSSへの、開発者ごとの貢献度を算出する。

```shell
export GITHUB_TOKEN="$(gh auth token)"
echo '{"name":"hono","repositories":["honojs/hono"]}' > target.json
node src/infra/github/fetch.ts --month 2026-11 --target target.json
node src/calc-contrib/code-github/main.ts --month 2026-11 --target target.json
```

順位と、Pointsに登録するCSVが、`src/calc-contrib/code-github/results/`に入る。

ライブラリそのものに点を付け、依存しているライブラリへ分ける。

```shell
echo '{"name":"hono","repositories":["honojs/hono"],"packages":["npm:hono"]}' > target.json
echo '{"own":0.5,"weights":{"evanw/esbuild":3}}' > weights.json
node src/infra/github-dependencies/fetch.ts --target target.json
node src/infra/package-registry/fetch.ts --month 2026-11 --target target.json
node src/calc-contrib/library-score/main.ts --month 2026-11 --target target.json
node src/calc-contrib/library-distribution/main.ts --points src/calc-contrib/library-score/results/{実行日時}/result.json --weights weights.json
```

世界中の論文の影響度を出す。全件の取得と計算で、約1時間半かかる。

```shell
pnpm install
node src/infra/openalex/fetch.ts --all
node src/calc-contrib/paper-openalex/main.ts --all
```

世界のサービスの利用者数と点を、100万位まで出す。取得には、環境変数の`CLOUDFLARE_API_TOKEN`が要る。用意のしかたは、[サービスの点](src/calc-contrib/service-score/document.md)に書く。

```shell
node src/infra/service-ranking/fetch.ts --month 2026-11
node src/calc-contrib/service-score/main.ts --month 2026-11
```

ほかの評価の取得の手順、取得済みのCSVの取り込み、数の読み直しは、[Infra](src/infra/document.md)に書く。
スクリプトの動かし方は、各フォルダの`document.md`に書く。
サイトの配信の手順は、[サイト](site/document.md)に書く。

## v0.1の設計で気を付けたこと

1. 疎結合
   - 評価軸、評価ロジック、データ取得元を、いつでも差し替えられるようにする。
   - 評価軸や評価ロジックのフォルダを消しても、ほかは動くようにする。冗長さより疎結合を優先する。
2. 簡潔さ
   - より多くの人に理解してもらうため、必要最小限の短いコードにする。

評価にはアサインも含まれるため、評価されるリポジトリでは`.github/CODEOWNERS`を設定し、レビュアーを自動で割り当てることを勧める。

## 参考

- [GitHub GraphQL API：DependencyGraphManifest](https://docs.github.com/en/graphql)
- [Google Open Source Insights（deps.dev）](https://github.com/google/deps.dev?tab=readme-ov-file#data)
- [Libraries.io API](https://libraries.io/api)
