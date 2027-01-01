# Sponsor Open Collective Contribution

## 概要

- Open CollectiveでOSSに寄付することによる貢献の度合いを、人ごとに点にして順位を出す
- `--target`を付けると、指定したOSSへの寄付だけを数える
- `--target`がなければ、OSS向けの運営団体`opensource`が預かる寄付を数える

## 必要なもの

- Node.js 22.23以上
- `src/infra/open-collective`で取得した`open-collective.db`

## 使い方

1. 寄付を取得する。`opensource`の1か月分は約5分、全期間は3〜4時間かかる。環境変数の`OPENCOLLECTIVE_TOKEN`にトークンを入れると、通信の間隔が7秒から1秒になる。`--target`を付けると、`openCollective`に書いた寄付先だけを読むため、1つの寄付先の1か月分なら約10秒で終わる。

   ```shell
   node src/infra/open-collective/fetch.ts --month 2026-11
   node src/infra/open-collective/fetch.ts --month 2026-11 --target target.json
   ```

2. 評価する。

   ```shell
   node src/calc-contrib/sponsor-open-collective/main.ts --month 2026-11
   node src/calc-contrib/sponsor-open-collective/main.ts --month 2026-11 --target target.json
   ```

- `--month YYYY-MM`、`--from YYYY-MM`と`--to YYYY-MM`、`--all`：期間。どれか1つを指定する。月はUTCで区切る。
- `--target {ファイル}`：特定のOSS
- `--criterion-id {ID}`：Pointsの評価軸のID

## 式

```text
寄付の点 = 満点 × ドル ÷ (ドル + 基準値)
人の点 = その人の寄付の点の合計
```

同じ人から同じ寄付先への、1か月の合計を1件とする。
満点と基準値は、`config.json`の`sponsorship`の`max`（100）と`half`（20ドル）。
匿名の寄付と、返金された寄付は数えない。
登録せずに寄付した人の寄付も、名前が仮のもので、点を渡す先が分からないため数えない。
団体からの寄付も、1人と同じように数える。
ドル以外で預かった寄付は、その月の1日のレートでドルに直す。

## 入力

- 取得したデータベース。取得が足りなければ、足りない月と取得のコマンドを表示して終わる。
- 対象のファイル（`--target`）。
  - `openCollective`：寄付先の名前。`https://opencollective.com/babel`なら`babel`。書くと、その寄付先への寄付だけを、どの団体が預かるものでも数える。
  - `repositories`：`openCollective`が空のときに使う。登録されたURLが、そのリポジトリか、その下のページのものである寄付先を、`opensource`から探す。

```json
{ "name": "babel", "repositories": ["babel/babel"], "openCollective": ["babel"] }
```

リポジトリではなく、所有者のURL（`https://github.com/babel`など）だけを登録している寄付先は、ほかのOSSへの寄付かもしれないため数えず、名前を表示する。
そのOSSの寄付先なら、名前を`openCollective`に書いて、取得からやり直す。

## 出力

このフォルダの`results/{実行日時}/`に出す。
終わりに、件数、人数、対象の期間を表示する。
`--all`は、2015年12月から、取得した最後の月までを評価し、「全期間（〜2026-11）」のように表示する。

- `ranking.csv`：1人1行の順位
- `result.jsonl`：月、寄付した人、寄付先ごとの合計を1行にしたもの。`count`はドル。
- `points-1.csv`：Pointsに登録するCSV。1,000行を超えると、`points-2.csv`から後にも分かれる。

## Points に登録する

登録する前に、Open Collectiveの規約で認められるかを、運営元へ確認する。

1. `points-1.csv`を、Pointsの直接評価のCSVとして登録する。
2. `--criterion-id`を省いたときは、登録の前に`evaluationCriterionId`の列へ評価軸のIDを書き入れる。

同じ月を2回登録すると、点も2回分付く。
合算（`calc-contrib/combine`）のCSVと、この評価のCSVは、どちらか一方だけを登録する。
