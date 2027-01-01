# Article Zenn Contribution

## 概要

- Zennの記事を書くことによる貢献の度合いを、人ごとに点にして順位を出す
- `--target`を付けると、指定したOSSの記事だけを数える

## 必要なもの

- Node.js 22.23以上
- `src/infra/zenn`で取得した`zenn.db`
- `src/infra/hatena-bookmark`で取得した`hatena-bookmark.db`（`--without-bookmarks`を付けるときは不要）

## 使い方

1. 記事を取得する。特定のOSSを評価するときは、`--target`を付けて、`zennTopics`のトピックを読む。

   ```shell
   node src/infra/zenn/fetch.ts --all --target target.json
   ```

2. はてなブックマークの件数を取得する。

   ```shell
   node src/infra/hatena-bookmark/fetch.ts --service zenn --month 2026-11
   ```

3. 評価する。

   ```shell
   node src/calc-contrib/article-zenn/main.ts --month 2026-11
   node src/calc-contrib/article-zenn/main.ts --month 2026-11 --target target.json
   ```

- `--month YYYY-MM`、`--from YYYY-MM`と`--to YYYY-MM`、`--all`：期間。どれか1つを指定する。月はUTCで区切る。
- `--target {ファイル}`：特定のOSS
- `--criterion-id {ID}`：Pointsの評価軸のID
- `--without-bookmarks`：はてなブックマークを使わず、いいねだけで計算する

## 式

```text
数 = いいね + はてなブックマーク
記事の点 = 満点 × 数 ÷ (数 + 基準値)
人の点 = その人の記事の点の合計
```

満点と基準値は、`config.json`の`article`の`max`（100）と`half`（10）。
反応がない記事は0点になる。

## 入力

- 取得したデータベース。取得が足りなければ、足りないものと取得のコマンドを表示して終わる。
- 対象のファイル（`--target`）。次の2つを読み、どちらかに当てはまる記事を数える。
  - `zennTopics`：記事のトピックが一致する。大文字と小文字は区別しない。記事が1件もないトピックは、名前を表示する。
  - `keywords`：題名に単語として含む。大文字と小文字は区別せず、前後が半角の英数字でなければ単語とみなす。

```json
{ "name": "hono", "keywords": ["Hono"], "zennTopics": ["hono"] }
```

## 出力

このフォルダの`results/{実行日時}/`に出す。
終わりに、件数、人数、対象の期間を表示する。
`--all`は「全期間（〜2026-11）」のように、使った最後の月を添える。

- `ranking.csv`：1人1行の順位
- `result.jsonl`：記事1件を1行にしたもの
- `points-1.csv`：Pointsに登録するCSV。1,000行を超えると、`points-2.csv`から後にも分かれる。

## Points に登録する

登録する前に、Zennの規約で認められるかを、運営元へ確認する。

1. `points-1.csv`を、Pointsの直接評価のCSVとして登録する。
2. `--criterion-id`を省いたときは、登録の前に`evaluationCriterionId`の列へ評価軸のIDを書き入れる。

同じ月を2回登録すると、点も2回分付く。
合算（`calc-contrib/combine`）のCSVと、この評価のCSVは、どちらか一方だけを登録する。
