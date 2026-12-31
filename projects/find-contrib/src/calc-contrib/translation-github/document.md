# Translation GitHub Contribution

## 概要

- OSSの文書の翻訳による貢献の度合いを、人ごとに点にして順位を出す
- GitHubのリポジトリの、翻訳を置いたパスのファイルを変えた、マージされたPRを数える

## 必要なもの

- Node.js 22.23以上
- `src/infra/github`で取得した`github.db`

## 使い方

1. 対象のファイルの`translations`に、翻訳のリポジトリとパスを書いて取得する。

   ```shell
   export GITHUB_TOKEN=$(gh auth token)
   node src/infra/github/fetch.ts --month 2026-11 --target target.json
   ```

2. 同じ期間と対象で評価する。

   ```shell
   node src/calc-contrib/translation-github/main.ts --month 2026-11 --target target.json
   ```

- `--month YYYY-MM`、`--from YYYY-MM`と`--to YYYY-MM`、`--all`：期間。どれか1つを指定する。月はUTCで区切る。
- `--target {ファイル}`：対象のOSS。必須。
- `--criterion-id {ID}`：Pointsの評価軸のID

## 式

```text
1件の点 = 満点
人の点 = その人の点の合計
```

翻訳のパスのファイルを変えた、マージされたPRを、作成者、リポジトリ、マージした日（UTC）ごとに1件へまとめ、PRの作成者に点を付ける。
満点は、`config.json`の`translation`の`max`（50）。
`url`と`date`は、その日に最初にマージされたPRのものとする。
種別が`User`のアカウントだけを数え、名前が`[bot]`で終わるものを除く。

PRを通さずに入れた翻訳と、ほかの人のPRの中で入れた翻訳は、点にならない。
原文の変更を取り込むPRも、翻訳のパスのファイルを変えていれば、その作成者の貢献として数える。

翻訳のリポジトリを`repositories`にも書くと、同じPRが`code-github`でも数えられる。

## 入力

- 取得したデータベース。足りなければ、足りない月か名前と、取得のコマンドを表示して終わる。
- 対象のファイル（`--target`）の`translations`。`path`は、リポジトリの直下からのパスで、フォルダでもファイルでもよい。リポジトリの全体が翻訳なら`.`と書く。

```json
{
  "name": "vue",
  "translations": [{ "repository": "vuejs-translations/docs-ja", "path": "src" }]
}
```

`path`が間違っていてもエラーにならず、0件になる。

## 出力

このフォルダの`results/{実行日時}/`に出す。
終わりに、件数、人数、対象の期間を表示する。

- `ranking.csv`：1人1行の順位
- `result.jsonl`：1件の貢献を1行にしたもの
- `points-1.csv`：Pointsに登録するCSV。1,000行を超えると、`points-2.csv`から後にも分かれる。

## Points に登録する

登録する前に、GitHubの規約で認められるかを、運営元へ確認する。

1. `points-1.csv`を、Pointsの直接評価のCSVとして登録する。
2. `--criterion-id`を省いたときは、登録の前に`evaluationCriterionId`の列へ評価軸のIDを書き入れる。

同じ月を2回登録すると、点も2回分付く。
合算（`calc-contrib/combine`）のCSVと、この評価のCSVは、どちらか一方だけを登録する。
