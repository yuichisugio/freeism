# Combine Contribution

## 概要

- 複数の評価の結果を合算して、人ごとの順位を出す
- 点は計算し直さず、各評価の`points`を足す

## 必要なもの

- Node.js 22.23以上
- 各評価が出した`result.jsonl`

## 使い方

1. 合算する評価を、同じ対象の指定で実行する。

   ```shell
   node src/calc-contrib/article-zenn/main.ts --month 2026-11
   ```

2. 出力された`result.jsonl`を、1つ以上指定して合算する。

   ```shell
   node src/calc-contrib/combine/main.ts src/calc-contrib/article-zenn/results/{実行日時}/result.jsonl
   ```

- `--criterion-id {ID}`：Pointsの評価軸のID

## 式

```text
人の点 = その人の貢献の点の合計
```

- `kind`、`url`、`date`、`userUrl`、`target`が同じ行が複数のファイルにあれば、点の大きい1件だけを数える。1つのファイルの中の同じ行は、同時に付けた2つのラベルのような別の貢献なので、どちらも数える。
- GitHubでの活動の点がマイナスの人は、ほかの評価の点から、その分が引かれる。
- GitHub名がある貢献は、その名前で1人にまとめる。大文字と小文字は区別しない。
- GitHub名がない貢献は、サービスのアカウントごとに1人とする。

## 入力

各評価の`result.jsonl`。
同じ対象の指定で出した結果どうしを渡す。
取得し直したら、合算する月をすべて評価し直してから渡す。取得し直す前の結果と混ぜると、名前を変えた人が2人に分かれたり、閉じ直したIssueを2回数えたりする。
すべてを対象にした結果と、特定のOSSの結果を一緒に渡すと、同じ貢献を2回数える。

## 出力

このフォルダの`results/{実行日時}/`に出す。

- `ranking.csv`：1人1行の順位。GitHub名がある人の`name`と`url`は、GitHub名とそのプロフィール。
- `result.jsonl`：重なりを除いた貢献1件を1行にしたもの
- `points-1.csv`：Pointsに登録するCSV。1,000行を超えると、`points-2.csv`から後にも分かれる。GitHub名ではまとめず、アカウント、月、対象ごとに1行にする。

## Points に登録する

登録する前に、合算した評価のサービスの規約で認められるかを、運営元へ確認する。

1. `points-1.csv`を、Pointsの直接評価のCSVとして登録する。
2. `--criterion-id`を省いたときは、登録の前に`evaluationCriterionId`の列へ評価軸のIDを書き入れる。

同じ月を2回登録すると、点も2回分付く。
評価ごとのCSVと、合算のCSVは、どちらか一方だけを登録する。
