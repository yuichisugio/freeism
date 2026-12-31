# Infra

## 概要

- サービスのデータを取得して、SQLiteのデータベースに保存する
- 点と順位は、`src/calc-contrib`の評価がデータベースを読んで出す
- 今あるのは、Zennの記事、本、スクラップの取得と、Zennの記事のはてなブックマークの件数の取得

## 必要なもの

- Node.js 22.23以上

## 使い方

コマンドは、`projects/find-contrib`で動かす。

1. Zennを取得する。特定のOSSを評価するときは、`--target`を付けて、`zennTopics`のトピックも読む。

   ```shell
   node src/infra/zenn/fetch.ts --all
   node src/infra/zenn/fetch.ts --all --target target.json
   ```

2. はてなブックマークの件数を取得する。Zennの取得が最後まで終わってから動かす。

   ```shell
   node src/infra/hatena-bookmark/fetch.ts --month 2026-11
   ```

3. 評価する。引数、式、出力は、[記事の評価の使い方](../calc-contrib/article-zenn/document.md)に書く。

   ```shell
   node src/calc-contrib/article-zenn/main.ts --month 2026-11
   ```

4. 必要なら、合算する。詳しくは、[合算の使い方](../calc-contrib/combine/document.md)に書く。

   ```shell
   node src/calc-contrib/combine/main.ts src/calc-contrib/article-zenn/results/{実行日時}/result.jsonl
   ```

期間と対象のファイルの書き方は、仕様書の[共通の引数](../../docs/specification/v0.3/main.ja.md#共通の引数)と[対象の指定](../../docs/specification/v0.3/main.ja.md#対象の指定)にある。
Zennの取得は、`--all`だけを受け付ける。

## 取得が止まったとき

同じコマンドを動かすと、残りを読む。
`Ctrl+C`で止めたときと、エラーで終わったときのどちらも同じ。
制限と失敗の扱いは、仕様書の[共通の決まり](../../docs/specification/v0.3/main.ja.md#共通の決まり)にある。

## 数を新しくしたいとき

データベースのファイルを消して、取得し直す。

| 新しくする数             | 消すファイル                                           |
| ------------------------ | ------------------------------------------------------ |
| Zennのいいねなど         | `src/infra/zenn/results/zenn.db`                       |
| はてなブックマークの件数 | `src/infra/hatena-bookmark/results/hatena-bookmark.db` |

Zennは、取得が最後まで終わった月より後の月に同じコマンドを動かすと、ファイルを消さなくても全体を読み直す。
はてなブックマークは、件数のある記事を読み直さない。

## クラウド環境で動かす

Zennの全件の取得は、数時間かかる。
クラウド環境で動かすときは、仕様書の[クラウド環境での全件取得](../../docs/specification/v0.3/main.ja.md#クラウド環境での全件取得)に従う。
