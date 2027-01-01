# Answer Stack Overflow Contribution

## 概要

- Stack Overflowの質問に答えることによる貢献の度合いを、人ごとに点にして順位を出す
- `--target`を付けると、指定したOSSの質問への回答だけを数える

## 必要なもの

- Node.js 22.23以上
- `src/infra/stack-overflow`で取得した`stack-overflow.db`

## 使い方

1. 質問と回答を取得する。
   - 特定のOSS：対象のファイルの`stackOverflowTags`のタグが付いた質問を、全期間から読む。質問の少ないタグなら、1つで約20秒かかる。
   - すべての回答：1か月分は約1分かかる。全期間は、[公式のデータダンプ](../../infra/document.md#stack-overflow)を取り込む。

   ```shell
   node src/infra/stack-overflow/fetch.ts --month 2026-11 --target target.json
   node src/infra/stack-overflow/fetch.ts --month 2026-11
   ```

   キーがなくても、1日に300回まで読める。使い切ると止まるため、翌日に同じコマンドを動かす。
   `reactjs`のように、1年の質問が3万件を超えるタグには、キーが要る。環境変数の`STACK_EXCHANGE_KEY`に入れる。

2. 評価する。

   ```shell
   node src/calc-contrib/answer-stack-overflow/main.ts --month 2026-11 --target target.json
   node src/calc-contrib/answer-stack-overflow/main.ts --month 2026-11
   ```

- `--month YYYY-MM`、`--from YYYY-MM`と`--to YYYY-MM`、`--all`：期間。どれか1つを指定する。月はUTCで区切る。`--all`は、`--target`のタグか、最初の月（2008年7月）からのすべてを取得したときに使える。
- `--target {ファイル}`：特定のOSS
- `--criterion-id {ID}`：Pointsの評価軸のID

## 式

```text
採用された回答の点 = 満点
ほかの回答の点 = 満点 × 票 ÷ (票 + 基準値)
人の点 = その人の回答の点の合計
```

満点と基準値は、`config.json`の`answer`の`max`（50）と`half`（5）。
票がマイナスの回答は、0票とみなす。
自分の質問への回答と、退会した人の回答は数えない。

## 入力

- 取得したデータベース。取得が足りなければ、足りないものと取得のコマンドを表示して終わる。
- 対象のファイル（`--target`）。`stackOverflowTags`のどれかが付いた質問への回答を数える。大文字と小文字は区別しない。質問が1件もないタグは、名前を表示する。`nextjs`（正式な名前は`next.js`）のような別名ではなく、質問のページに表示される名前を書く。

```json
{ "name": "hono", "stackOverflowTags": ["hono"] }
```

## 出力

このフォルダの`results/{実行日時}/`に出す。
終わりに、件数、人数、対象の期間を表示する。
`--all`は、取得した最後の月までを評価し、「全期間（〜2026-11）」のように表示する。
すべての回答の全期間は、約3,300万件、265万人になる。約4分かかり、メモリを約4GB、`results`に約10GB使う。メモリが足りずに止まるときは、`node`の後に`--max-old-space-size=8192`を付ける。

- `ranking.csv`：1人1行の順位
- `result.jsonl`：回答1件を1行にしたもの。`count`は票、`accepted`は採用されたか。
- `points-1.csv`：Pointsに登録するCSV。1,000行を超えると、`points-2.csv`から後にも分かれる。

## Points に登録する

1. `points-1.csv`を、Pointsの直接評価のCSVとして登録する。
2. `--criterion-id`を省いたときは、登録の前に`evaluationCriterionId`の列へ評価軸のIDを書き入れる。

同じ月を2回登録すると、点も2回分付く。
合算（`calc-contrib/combine`）のCSVと、この評価のCSVは、どちらか一方だけを登録する。
