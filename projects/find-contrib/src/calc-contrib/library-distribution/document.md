# library-distribution

## 概要

- `library-score`が付けたライブラリの点を、本体と、直接使っているライブラリに分ける。
- 重みを変えた計算は、データベースだけを読むため、通信せずにやり直せる。

## 必要なもの

- Node.js 22.23以上
- 環境変数の`GITHUB_TOKEN`。依存の取得に使う。権限は要らない。`gh`を使っていれば、`export GITHUB_TOKEN=$(gh auth token)`で渡せる
- `src/infra/github-dependencies`で取得した`github-dependencies.db`
- `src/calc-contrib/library-score`が出した`result.json`

## 使い方

1. 依存を取得し、ライブラリに点を付ける。

   ```shell
   node src/infra/github-dependencies/fetch.ts --target target.json
   node src/infra/package-registry/fetch.ts --month 2026-11 --target target.json
   node src/calc-contrib/library-score/main.ts --month 2026-11 --target target.json
   ```

2. 分ける。

   ```shell
   node src/calc-contrib/library-distribution/main.ts --points src/calc-contrib/library-score/results/{実行日時}/result.json --weights weights.json
   ```

- `--points {ファイル}`：`library-score`の`result.json`。必須。
- `--weights {ファイル}`：重み。省くと、本体に半分を残し、依存先を同じ重みにする。

取得は、今の月に読んだリポジトリを読み直さない。`--refresh YYYY-MM-DD`を付けると、その日付より前に読んだものを読み直す。

## 依存先

- GitHubの依存関係の一覧のうち、lockファイル（名前は`src/infra/github-dependencies/config.json`）に書かれたものと、間接の依存を除いたもの。開発用の依存と、GitHub Actionsのワークフローで使うものも含める。
- リポジトリごとに1つにまとめる。リポジトリが分からないものは、`{管理ツール}:{名前}`ごとに1つにする。
- 対象のOSS自身は除く。
- 一覧にないものは、分ける先に入らない。

## 式

```text
本体の点   = ライブラリの点 × own
依存先の点 = ライブラリの点 × (1 − own) × その依存先の重み ÷ 重みの合計
```

依存先がないか、重みの合計が0なら、すべてを本体の点とする。
本体と依存先の点の合計は、ライブラリの点と同じになる。
`own`と重みの既定の値は、`config.json`の`own`（0.5）と`weight`（1）。

## 重み

```json
{ "own": 0.5, "exclude": ["benchmarks/"], "weights": { "evanw/esbuild": 3, "npm:tinybench": 0 } }
```

| 項目      | 内容                                                          | 省いたとき |
| --------- | ------------------------------------------------------------- | ---------- |
| `own`     | 本体に残す割合。0から1                                        | 0.5        |
| `exclude` | 依存を読まないファイルの、パスの始まり                        | `[]`       |
| `weights` | 依存先ごとの重み。0以上の数。名前は大文字と小文字を区別しない | 1          |

`weights`の名前が依存先になければ、名前を表示して続ける。
知らない項目や、範囲の外の値は、エラーにする。

## 出力

このフォルダの`results/{実行日時}/`に出す。

- `result.json`：分けた点、使った重み、本体と依存先の一覧
- `distribution.csv`：本体と依存先を点の高い順に並べたもの。列は`rank`、`name`、`points`（小数第1位まで）、`weight`、`manifests`（書かれているファイルの数）、`url`。本体の行は、`weight`と`manifests`が空欄。
