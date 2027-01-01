# Sponsor GitHub Contribution

## 概要

- GitHub SponsorsでOSSの開発者や団体を支援することによる貢献の度合いを、人ごとに点にして順位を出す
- `--target`を付けると、指定したOSSの支援先への支援だけを数える
- `--target`がなければ、支援を受け取れるすべてのアカウントへの支援を数える

## 必要なもの

- Node.js 22.23以上
- 環境変数の`GITHUB_TOKEN`。権限は要らない。`gh`を使っていれば、`export GITHUB_TOKEN=$(gh auth token)`で渡せる
- `src/infra/github-sponsors`で取得した`github-sponsors.db`

## 使い方

1. 支援を取得する。読めるのは今の状態だけのため、期間の引数はない。特定のOSSなら数秒から数十秒、全体は約2〜4時間（見込み）かかる。途中で止めたら、同じコマンドで続きを読む。

   ```shell
   node src/infra/github-sponsors/fetch.ts --target target.json
   node src/infra/github-sponsors/fetch.ts
   ```

2. 評価する。

   ```shell
   node src/calc-contrib/sponsor-github/main.ts --month 2026-11 --target target.json
   node src/calc-contrib/sponsor-github/main.ts --month 2026-11
   ```

- `--month YYYY-MM`、`--from YYYY-MM`と`--to YYYY-MM`、`--all`：期間。どれか1つを指定する。月はUTCで区切る。
- `--target {ファイル}`：特定のOSS
- `--criterion-id {ID}`：Pointsの評価軸のID

同じ月に読んだものは読み直さない。読み直すときは、取得に`--refresh YYYY-MM-DDTHH:MM`を付ける。

## 支援した月の数え方

- 続いている支援は、始めた月から、取得した月までのすべてを数える。
- 終わった支援と、1回だけの支援は、始めた月と、今の金額を選んだ月だけを数える。GitHubは、終わった日時を返さないため。
- 取得を繰り返すと、前に確かめた月は残る。毎月取得すると、あとで終わった支援も数えられる。

## 式

```text
人の点 = 満点 × 支援した月の数（支援先ごと）
```

1人、1つの支援先、1か月を1件とする。
満点は、`config.json`の`sponsorship`の`max`（20）。
団体からの支援も、1人と同じように数える。
自分自身への支援は数えない。
非公開の支援は取得できないため、GitHubの画面の支援者の数より少なくなる。

## 入力

- 取得したデータベース。期間の終わりより後に取得していなければ、足りない月と取得のコマンドを表示して終わる。
- 対象のファイル（`--target`）の`repositories`。支援先は、リポジトリの所有者と、リポジトリが「Sponsor this project」に載せているアカウントのうち、支援を受け取れるもの。

```json
{ "name": "hono", "repositories": ["honojs/hono"] }
```

## 出力

このフォルダの`results/{実行日時}/`に出す。
終わりに、件数、人数、対象の期間を表示する。

- `ranking.csv`：1人1行の順位
- `result.jsonl`：月、支援した人、支援先ごとを1行にしたもの
- `points-1.csv`：Pointsに登録するCSV。1,000行を超えると、`points-2.csv`から後にも分かれる。

## Points に登録する

登録する前に、GitHubの規約で認められるかを、運営元へ確認する。

1. `points-1.csv`を、Pointsの直接評価のCSVとして登録する。
2. `--criterion-id`を省いたときは、登録の前に`evaluationCriterionId`の列へ評価軸のIDを書き入れる。

同じ月を2回登録すると、点も2回分付く。
合算（`calc-contrib/combine`）のCSVと、この評価のCSVは、どちらか一方だけを登録する。
