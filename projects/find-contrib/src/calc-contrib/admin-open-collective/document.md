# Admin Open Collective Contribution

## 概要

- Open CollectiveでOSSの寄付の窓口を管理することによる貢献の度合いを、人ごとに点にして順位を出す
- `--target`を付けると、指定したOSSの寄付先の管理者だけを数える
- `--target`がなければ、OSS向けの運営団体`opensource`が預かる寄付先の管理者を数える

## 必要なもの

- Node.js 22.23以上
- `src/infra/open-collective`で取得した`open-collective.db`

## 使い方

1. 管理者を取得する。寄付と同じコマンドで集まる。時間は、[寄付の評価](../sponsor-open-collective/document.md)に書く。

   ```shell
   node src/infra/open-collective/fetch.ts --month 2026-11
   node src/infra/open-collective/fetch.ts --month 2026-11 --target target.json
   ```

2. 評価する。

   ```shell
   node src/calc-contrib/admin-open-collective/main.ts --month 2026-11
   node src/calc-contrib/admin-open-collective/main.ts --month 2026-11 --target target.json
   ```

- `--month YYYY-MM`、`--from YYYY-MM`と`--to YYYY-MM`、`--all`：期間。どれか1つを指定する。月はUTCで区切る。
- `--target {ファイル}`：特定のOSS
- `--criterion-id {ID}`：Pointsの評価軸のID

## 式

```text
管理者の点 = 満点 × 1
人の点 = その人の管理者の点の合計
```

1人が1つの寄付先の管理者だった1か月を、1件とする。
満点は、`config.json`の`administration`の`max`（30）。
管理者になった月から、最後に確かめた月までを数える。
Open Collectiveは、やめた人を返さないため、最初に取得する前にやめた人は数えられない。

## 入力

- 取得したデータベース。取得が足りなければ、足りない月と取得のコマンドを表示して終わる。
- 対象のファイル（`--target`）。書き方は、[寄付の評価](../sponsor-open-collective/document.md)と同じ。

```json
{ "name": "babel", "repositories": ["babel/babel"], "openCollective": ["babel"] }
```

## 出力

このフォルダの`results/{実行日時}/`に出す。
終わりに、件数、人数、対象の期間を表示する。
`--all`は、管理者になった月から、取得した月の前の月までを評価し、「全期間（〜2026-11）」のように表示する。

- `ranking.csv`：1人1行の順位
- `result.jsonl`：月、管理者、寄付先ごとに1行
- `points-1.csv`：Pointsに登録するCSV。1,000行を超えると、`points-2.csv`から後にも分かれる。

## Points に登録する

登録する前に、Open Collectiveの規約で認められるかを、運営元へ確認する。

1. `points-1.csv`を、Pointsの直接評価のCSVとして登録する。
2. `--criterion-id`を省いたときは、登録の前に`evaluationCriterionId`の列へ評価軸のIDを書き入れる。

同じ月を2回登録すると、点も2回分付く。
合算（`calc-contrib/combine`）のCSVと、この評価のCSVは、どちらか一方だけを登録する。
