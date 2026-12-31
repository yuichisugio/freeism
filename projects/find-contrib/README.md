# find-contrib

[English](docs/README.en.md) | 日本語（本ページ）

貢献を見つけ、貢献度を算出するツールをまとめたプロジェクト。

## 仕様

| 版   | 内容                                                                  | 文書                                                                                                                            |
| ---- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| v0.1 | 1つのOSSの依存関係と貢献度を調べるCLI                                 | [貢献の発見](docs/specification/v0.1/find.ja.md)、[貢献度の算出](docs/specification/v0.1/calc.ja.md)                            |
| v0.2 | スクリプト集とサイト、主要なOSSの貢献者を網羅的に評価するランキング   | [スクリプト集とサイト](docs/specification/v0.2/scripts-and-site.ja.md)、[OSS貢献ランキング](docs/specification/v0.2/main.ja.md) |
| v0.3 | サービスのデータをSQLiteに集め、貢献の方法ごとに共通の式で採点するCLI | [貢献のデータベースと共通の採点](docs/specification/v0.3/main.ja.md)                                                            |

## フォルダ構造

`src/`の1フォルダを、1つのスクリプトとする。
v0.3の`src/infra/`と`src/calc-contrib/`は取得と評価に分け、その中のフォルダ1つを1つの取得か評価とする。

| フォルダ                        | 役割                                              | 状態                                                                                                                                                   |
| ------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/github-developer-contrib/` | 特定のOSSの開発者の活動を、種類ごとに詳しく調べる | GitHubに対応                                                                                                                                           |
| `src/oss-contributor-ranking/`  | OSS全体の貢献者の貢献度を算出し、ランキングを作る | 取得、計算、確認に対応                                                                                                                                 |
| `src/dependencies-oss-contrib/` | 開発で使っているOSSの貢献度を算出する             | 人が付けた点の平均に対応                                                                                                                               |
| `src/github-oss-contrib/`       | 広く使われているOSSの貢献度を算出する             | npmとGitHubに対応                                                                                                                                      |
| `src/software-dependencies/`    | 指定したOSSが依存するOSSを見つける                | GitHub SBOMに対応。パッケージファイルとパッケージマネージャーのAPIは未実装                                                                             |
| `src/infra/`                    | サービスのデータを取得してSQLiteに保存する        | Zenn、Qiita、dev.toの記事と、そのはてなブックマークの件数、Stack Overflow、Open Collective、Chromeウェブストア、GitHubに対応                           |
| `src/calc-contrib/`             | 取得したデータから貢献度を算出する                | Zenn、Qiita、dev.toの記事、Stack Overflowの回答、Open Collectiveの寄付と管理者、Chrome拡張機能、GitHubのコード、脆弱性の報告、翻訳の評価と、合算に対応 |
| `site/`                         | スクリプトの計算方法と結果を見せるサイト          | 10の評価と、3つのスクリプトを載せる                                                                                                                    |

スクリプトと`src/calc-contrib/`の10の評価は、各フォルダの`script.json`に、名前、評価軸、必要な道具、手順、式の要約を書く。

## 前提条件

- bashが動く環境（macOS / Linux）
- `curl`、`jq`、`gh`（`gh auth login`で認証しておく）

OSS貢献ランキングは、Node.js 26.15.1とpnpm 12.31.0を使う。
v0.3の取得と評価は、Node.js 22.23以上を使う。

スクリプトごとの追加の条件は、各フォルダの`document.md`に書く。

## 使い方

依存するOSSを見つける。

```shell
./src/software-dependencies/main.sh --owner ryoppippi --repo ccusage
```

結果は`src/software-dependencies/results/{実行日時}/result.json`に入る。

指定したOSSへの、開発者ごとの貢献度を算出する。

```shell
export GITHUB_TOKEN="$(gh auth token)"
echo '{"name":"hono","repositories":["honojs/hono"]}' > target.json
node src/infra/github/fetch.ts --month 2026-11 --target target.json
node src/calc-contrib/code-github/main.ts --month 2026-11 --target target.json
```

順位と、Pointsに登録するCSVが、`src/calc-contrib/code-github/results/`に入る。
ほかの評価の取得の手順、取得済みのCSVの取り込み、数の読み直しは、[Infra](src/infra/document.md)に書く。
スクリプトの動かし方は、各フォルダの`document.md`に書く。

### OSS貢献ランキング

公開した入力のスナップショットから、順位を計算する。

```shell
pnpm install --frozen-lockfile
cd projects/find-contrib
# 2027-01-15は例の日付。まだ公開していない。
pnpm ranking calculate --snapshot 2027-01-15 --formula f1
```

スナップショットの入手、順位の照合、取得から公開まで、非表示の依頼への対応は、[OSS貢献ランキングの手順](src/oss-contributor-ranking/document.md)に書く。

### 依存するOSSの出力形式

```json
{
  "meta": {
    "createdAt": "2025-08-20T00:00:00Z",
    "specified-oss": { "owner": "ryoppippi", "Repository": "ccusage" }
  },
  "data": [{ "host": "cargo", "repo": "adler2", "purl": "pkg:cargo/adler2@2.0.1" }]
}
```

## v0.1の設計で気を付けたこと

1. 疎結合
   - 評価軸、評価ロジック、データ取得元を、いつでも差し替えられるようにする。
   - 評価軸や評価ロジックのフォルダを消しても、ほかは動くようにする。冗長さより疎結合を優先する。
2. 簡潔さ
   - より多くの人に理解してもらうため、必要最小限の短いコードにする。
3. シェルスクリプト
   - どの言語を学ぶ人でも読みやすく、環境構築が楽で、要件が変わってもすぐ直せる。

評価にはアサインも含まれるため、評価されるリポジトリでは`.github/CODEOWNERS`を設定し、レビュアーを自動で割り当てることを勧める。

## 参考

- [GitHub Dependency Graph SBOM](https://docs.github.com/ja/rest/dependency-graph/sboms)
- [Google Open Source Insights（deps.dev）](https://github.com/google/deps.dev?tab=readme-ov-file#data)
- [Libraries.io API](https://libraries.io/api)
