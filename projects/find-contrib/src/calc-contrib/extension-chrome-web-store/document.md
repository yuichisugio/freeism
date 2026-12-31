# Extension Chrome Web Store Contribution

## 概要

- Chrome拡張機能を公開することによる貢献の度合いを、拡張機能ごとと作者ごとに点にして、順位を出す
- 利用者数が多く、ストアの星の評価も高いものほど、点が高くなる
- `--target`を付けると、指定した拡張機能だけを数える

## 必要なもの

- Node.js 22.23以上
- `src/infra/chrome-web-store`で取得した`chrome-web-store.db`

## 使い方

1. 拡張機能を取得する。すべてを読むと、毎秒約2MBの回線で約8時間半かかる。`--target`を付けると、指定した拡張機能だけを読む。

   ```shell
   node src/infra/chrome-web-store/fetch.ts --all
   node src/infra/chrome-web-store/fetch.ts --all --target target.json
   ```

2. 評価する。

   ```shell
   node src/calc-contrib/extension-chrome-web-store/main.ts --all
   node src/calc-contrib/extension-chrome-web-store/main.ts --month 2026-11 --target target.json
   ```

- `--month YYYY-MM`、`--from YYYY-MM`と`--to YYYY-MM`、`--all`：期間。どれか1つを指定する。月はUTCで区切る。
- `--target {ファイル}`：特定のOSS
- `--criterion-id {ID}`：Pointsの評価軸のID

拡張機能は、最初に公開した月にだけ数える。
今の全体の順位は、`--all`で見る。

## 式

```text
評価の割合 = (平均評価 × 評価の件数 + 4 × 10) ÷ (評価の件数 + 10) ÷ 5
拡張機能の点 = 満点 × 利用者数 ÷ (利用者数 + 基準値) × 評価の割合
作者の点 = その作者の拡張機能の点の合計
```

満点、基準値、4、10は、`config.json`の`extension`の`max`（100）、`half`（1000）、`rating`、`ratingCount`。
利用者がいない拡張機能は0点になる。
評価がない拡張機能は、星4として計算する。

## 入力

- 取得したデータベース。取得が足りなければ、足りない月と取得のコマンドを表示して終わる。
- 対象のファイル（`--target`）。`chromeExtensions`に、拡張機能のIDを書く。IDは、ストアのURLの末尾にある32文字。公開中の拡張機能ではないIDは、表示して続ける。取得した国では見られない拡張機能も、ここに出る。

```json
{ "name": "hono", "chromeExtensions": ["{拡張機能のID}"] }
```

## 出力

このフォルダの`results/{実行日時}/`に出す。
終わりに、件数、人数、対象の期間を表示する。

- `ranking.csv`：作者の順位。1人1行
- `extensions.csv`：拡張機能の順位。1件1行
- `result.jsonl`：拡張機能1件を1行にしたもの
- `points-1.csv`：Pointsに登録するCSV。1,000行を超えると、`points-2.csv`から後にも分かれる。

ストアには作者のページがないため、作者のURLは、取得した中で、その作者が最初に公開した拡張機能のページにする。
表示名がないか、メールアドレスを表示名にしている作者は、ストアが付けたIDを名前にする。

## Points に登録する

登録する前に、Googleの規約で認められるかを、運営元へ確認する。

1. `points-1.csv`を、Pointsの直接評価のCSVとして登録する。
2. `--criterion-id`を省いたときは、登録の前に`evaluationCriterionId`の列へ評価軸のIDを書き入れる。

同じ月を2回登録すると、点も2回分付く。
合算（`calc-contrib/combine`）のCSVと、この評価のCSVは、どちらか一方だけを登録する。
