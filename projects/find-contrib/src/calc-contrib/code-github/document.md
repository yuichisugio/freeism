# Code GitHub Contribution

## 概要

- GitHubのPR、直接コミット、レビュー、Issue、Discussionの回答による貢献の度合いを、人ごとに点にして順位を出す
- `--target`で特定のOSSだけ、`--min-stars`で指定したスター数以上のすべてのリポジトリを数える

## 必要なもの

- Node.js 22.23以上
- `src/infra/github`で取得した`github.db`

## 使い方

1. GitHubのデータを取得する。Honoの1か月分は約15秒、全期間は約2分かかる。スター数ごとの時間は、仕様書の[スター数ごとの目安](../../../docs/specification/v0.3/main.ja.md#スター数ごとの目安)にある。

   ```shell
   export GITHUB_TOKEN=$(gh auth token)
   node src/infra/github/fetch.ts --month 2026-11 --target target.json
   ```

2. 同じ期間と対象で評価する。

   ```shell
   node src/calc-contrib/code-github/main.ts --month 2026-11 --target target.json
   ```

- `--month YYYY-MM`、`--from YYYY-MM`と`--to YYYY-MM`、`--all`：期間。どれか1つを指定する。月はUTCで区切る。
- `--target {ファイル}`、`--min-stars {数}`：対象。どちらか1つを指定する。
- `--criterion-id {ID}`：Pointsの評価軸のID

`--min-stars 100`で取得したデータは、`--min-stars 1000`のように、より大きい数の評価にも使える。
毎月くり返すときは、使う中でいちばん小さい数で取得する。大きい数だけで取得し直すと、その数を下回ったリポジトリが、小さい数の評価から抜ける。

貢献が約300万件を超える期間を1回で評価すると、メモリの上限に達して`heap out of memory`で終わることがある。
期間を分けるか、上限を上げて動かす。

```shell
node --max-old-space-size=16384 src/calc-contrib/code-github/main.ts --from 2026-01 --to 2026-11 --min-stars 1000
```

## 式

```text
1件の点 = 満点
人の点 = その人の点の合計
```

満点は、`config.json`の種類ごとの`max`。

| 種類                | 数えるもの                                                                   | 誰の貢献か     | 満点 | 月を決める日時     |
| ------------------- | ---------------------------------------------------------------------------- | -------------- | ---: | ------------------ |
| `pull_request`      | マージされたPR                                                               | 作成者         |  100 | マージした日時     |
| `direct_commit`     | PRを通らずに既定のブランチへ入ったコミット。1人、1リポジトリ、1日を1件とする | 作者           |  100 | コミットした日時   |
| `review`            | マージされたPRへのレビュー。1つのPRに1人1件とする                            | レビューした人 |   50 | PRをマージした日時 |
| `completed_issue`   | 完了として閉じたIssue                                                        | 報告者         |   30 | 閉じた日時         |
| `discussion_answer` | 解決として選ばれた回答                                                       | 回答者         |   30 | 選ばれた日時       |

- 自分のPRに書いたレビューと、自分の質問への回答は数えない。
- 直接コミットは、親が2つ以上あるマージコミットを除く。同じ日の2件目からは点が付かず、`url`と`date`は、その日の最初のコミットのものとする。
- 種別が`User`のアカウントだけを数え、名前が`[bot]`で終わるものを除く。GitHubのアカウントと結び付いていないコミットと、削除されたアカウントも数えない。

## 入力

- 取得したデータベース。足りなければ、足りない月か名前と、取得のコマンドを表示して終わる。
- 対象のファイル（`--target`）の`repositories`。名前が変わったリポジトリは、取得で使った名前なら、前の名前でも見つかる。

```json
{ "name": "hono", "repositories": ["honojs/hono"] }
```

## 出力

このフォルダの`results/{実行日時}/`に出す。
終わりに、件数、人数、対象の期間を表示する。

- `ranking.csv`：1人1行の順位。種類ごとの点と件数の列がある。
- `result.jsonl`：1件の貢献を1行にしたもの。`target`は、`--target`なら対象のファイルの`name`、`--min-stars`ならリポジトリの名前。
- `points-1.csv`：Pointsに登録するCSV。1,000行を超えると、`points-2.csv`から後にも分かれる。

## Points に登録する

登録する前に、GitHubの規約で認められるかを、運営元へ確認する。

1. `points-1.csv`を、Pointsの直接評価のCSVとして登録する。
2. `--criterion-id`を省いたときは、登録の前に`evaluationCriterionId`の列へ評価軸のIDを書き入れる。

同じ月を2回登録すると、点も2回分付く。
合算（`calc-contrib/combine`）のCSVと、この評価のCSVは、どちらか一方だけを登録する。
