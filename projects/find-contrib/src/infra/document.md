# Infra

## 概要

- サービスのデータを取得して、SQLiteのデータベースに保存する
- 点と順位は、`src/calc-contrib`の評価がデータベースを読んで出す
- 今あるのは、次の取得
  - Zennの記事、本、スクラップ
  - Qiitaの記事
  - dev.toの記事
  - 3つのサービスの記事の、はてなブックマークの件数
  - Stack Overflowの質問と回答
  - Open Collectiveの寄付と、寄付先の管理者
  - Chromeウェブストアのアイテム
  - GitHubのPR、レビュー、Issue、Discussionの回答、コミットと、公開された脆弱性の報告

## 必要なもの

- Node.js 22.23以上
- サービスのトークンかキー。環境変数に入れる。

| 環境変数               | 要るとき                                                                                   | なくても読める範囲     |
| ---------------------- | ------------------------------------------------------------------------------------------ | ---------------------- |
| `GITHUB_TOKEN`         | いつも。権限は要らない。`gh`を使っていれば、`export GITHUB_TOKEN=$(gh auth token)`で渡せる | なし                   |
| `QIITA_TOKEN`          | 全期間。権限は`read_qiita`だけでよい                                                       | 1時間に60回まで        |
| `DEV_TO_API_KEY`       | `--target`を付けず、すべての記事を読むとき                                                 | タグを指定した記事     |
| `STACK_EXCHANGE_KEY`   | 1日に300回より多く読むとき。`reactjs`のように、1年の質問が3万件を超えるタグには必須        | 1日に300回まで         |
| `OPENCOLLECTIVE_TOKEN` | なくてもよい。あると、約7倍の速さで読める                                                  | すべて。7秒に1回で読む |

## 使い方

コマンドは、`projects/find-contrib`で動かす。

1. サービスのデータを取得する。
   - Zenn：`--all`だけを受け付ける。特定のOSSを評価するときは、`--target`を付けて、`zennTopics`のトピックも読む。
   - Qiita：月ごとに読める。1か月分は、トークンがあれば約4分、なければ約3時間かかる。
   - dev.to：月ごとに読める。1か月分は約5分かかる。`--target`を付けると、期間によらず、`devToTags`のタグの全期間を読む。
   - Stack Overflow：月ごとに読める。1か月分は約1分かかる。`--target`を付けると、期間によらず、`stackOverflowTags`のタグの全期間を読む。質問の少ないタグなら、1つで約20秒かかる。
   - Open Collective：月ごとに読める。1か月分は約5分、全期間は3〜4時間かかる。`--target`を付けると、`openCollective`の寄付先だけを読む。1つの寄付先の1か月分なら、約10秒で終わる。
   - Chromeウェブストア：`--all`だけを受け付ける。`--target`を付けると、`chromeExtensions`の拡張機能だけを読む。拡張機能の公開者として登録している人は、動かす前にデベロッパー契約の4.4.2を確かめる。
   - GitHub：`--target`を付けると、`repositories`と`translations`のリポジトリだけを読む。Honoなら、1か月分は約15秒、全期間は約2分かかる。`--min-stars`を付けると、その数以上のスターが付いたすべてのリポジトリを読む。時間は[スター数ごとの目安](../../docs/specification/v0.3/main.ja.md#スター数ごとの目安)を見て、大きい数から始める。
   - GitHubの脆弱性の報告：引数はない。いつも全件を読み、約12分かかる。

   ```shell
   node src/infra/zenn/fetch.ts --all
   node src/infra/zenn/fetch.ts --all --target target.json
   node src/infra/qiita/fetch.ts --month 2026-11
   node src/infra/dev-to/fetch.ts --month 2026-11
   node src/infra/dev-to/fetch.ts --month 2026-11 --target target.json
   node src/infra/stack-overflow/fetch.ts --month 2026-11
   node src/infra/stack-overflow/fetch.ts --month 2026-11 --target target.json
   node src/infra/open-collective/fetch.ts --month 2026-11
   node src/infra/open-collective/fetch.ts --month 2026-11 --target target.json
   node src/infra/chrome-web-store/fetch.ts --all
   node src/infra/chrome-web-store/fetch.ts --all --target target.json
   node src/infra/github/fetch.ts --month 2026-11 --target target.json
   node src/infra/github/fetch.ts --month 2026-11 --min-stars 100000
   node src/infra/github/fetch-advisories.ts
   ```

2. 記事には、はてなブックマークの件数も取得する。記事の取得が終わってから動かす。dev.toのタグだけを取得したときは、同じ`--target`を付ける。

   ```shell
   node src/infra/hatena-bookmark/fetch.ts --service zenn --month 2026-11
   node src/infra/hatena-bookmark/fetch.ts --service qiita --month 2026-11
   node src/infra/hatena-bookmark/fetch.ts --service dev-to --month 2026-11 --target target.json
   ```

3. 評価する。引数、式、出力は、評価ごとの文書に書く。
   - [Zennの記事](../calc-contrib/article-zenn/document.md)
   - [Qiitaの記事](../calc-contrib/article-qiita/document.md)
   - [dev.toの記事](../calc-contrib/article-dev-to/document.md)
   - [Stack Overflowの回答](../calc-contrib/answer-stack-overflow/document.md)
   - [Open Collectiveの寄付](../calc-contrib/sponsor-open-collective/document.md)
   - [Open Collectiveの管理者](../calc-contrib/admin-open-collective/document.md)
   - [Chrome拡張機能](../calc-contrib/extension-chrome-web-store/document.md)
   - [GitHubのコード](../calc-contrib/code-github/document.md)
   - [GitHubの脆弱性の報告](../calc-contrib/vulnerability-github/document.md)
   - [GitHubの翻訳](../calc-contrib/translation-github/document.md)

   ```shell
   node src/calc-contrib/article-zenn/main.ts --month 2026-11
   node src/calc-contrib/article-qiita/main.ts --month 2026-11
   node src/calc-contrib/article-dev-to/main.ts --month 2026-11 --target target.json
   node src/calc-contrib/answer-stack-overflow/main.ts --month 2026-11
   node src/calc-contrib/sponsor-open-collective/main.ts --month 2026-11
   node src/calc-contrib/admin-open-collective/main.ts --month 2026-11
   node src/calc-contrib/extension-chrome-web-store/main.ts --all
   node src/calc-contrib/code-github/main.ts --month 2026-11 --target target.json
   node src/calc-contrib/vulnerability-github/main.ts --month 2026-11
   node src/calc-contrib/translation-github/main.ts --month 2026-11 --target target.json
   ```

4. 必要なら、合算する。詳しくは、[合算の使い方](../calc-contrib/combine/document.md)に書く。

   ```shell
   node src/calc-contrib/combine/main.ts src/calc-contrib/article-zenn/results/{実行日時}/result.jsonl src/calc-contrib/article-qiita/results/{実行日時}/result.jsonl
   ```

期間と対象のファイルの書き方は、仕様書の[共通の引数](../../docs/specification/v0.3/main.ja.md#共通の引数)と[対象の指定](../../docs/specification/v0.3/main.ja.md#対象の指定)にある。

## 取得済みのCSVを取り込む

引き継ぎ資料のCSVを取り込むと、その分の取得を省ける。
取り込みは、`fetch.ts`で取得を始める前に行う。始めたあとに取り込むと、Qiitaは、途中まで読んだ月の数がCSVの古い数に戻る。Chromeウェブストアは取り込めないため、取得した分を捨ててよければ、`src/infra/chrome-web-store/results/chrome-web-store.db`を消してから取り込む。

Qiitaは、`--fetched-at`に、CSVの中身を取得した日時を渡す。

```shell
node src/infra/qiita/import.ts --articles articles.csv --authors authors.csv --fetched-at 2026-12-31T00:00:00+09:00
```

取り込む月の件数を検索で確かめるため、1か月につき1回の通信をする。
飛ばした月と理由を表示するので、残りは`node src/infra/qiita/fetch.ts --all`で読む。

Chromeウェブストアは、`--fetched-at`に、CSVの中身の取得を始めた日時を渡す。
この日時の前の月までを、評価できるようになる。

```shell
node src/infra/chrome-web-store/import.ts --items items_basic.csv --unavailable unavailable_ids.csv --fetched-at 2026-12-30T22:59:00+09:00
```

取り込んだあとで`node src/infra/chrome-web-store/fetch.ts --all`を動かすと、残りのアイテムだけを読んで、取得が終わる。
次の月に、CSVを取得した国とは別の国から読み直すと、約1.6%の拡張機能が順位から抜けることがある。

## 取得が止まったとき

同じコマンドを動かすと、残りを読む。
`Ctrl+C`で止めたときと、エラーで終わったときのどちらも同じ。
通信が切れたり、パソコンがスリープしたりすると止まるため、長く動かすときはスリープを止めておく。
Qiitaで1時間の回数を使い切ると、続きを読める時刻を表示して、自動で待つ。
GitHubで1時間の点数を使い切ったときも、戻る時刻まで自動で待つ。
Stack Overflowで1日の回数を使い切ると、理由を表示して止まる。翌日に同じコマンドを動かすと、残りを読む。
失敗の表示には`STACK_EXCHANGE_KEY`の値が入ることがあるため、Issueなどに貼るときは消す。
大きな書き込みの途中で強制終了すると、評価が`attempt to write a readonly database`で終わることがある。同じ取得のコマンドを動かすと直る。
制限と失敗の扱いは、仕様書の[共通の決まり](../../docs/specification/v0.3/main.ja.md#共通の決まり)にある。

## 見られなかった件数が多すぎるとき

取得が最後まで終わると、記事か公開中のアイテムの件数と、種類ごとの見られなかった単位の件数を表示する。
Zennが403で遮断した分も見られなかった単位になるため、件数が多すぎるときは、未読に戻して読み直す。
403で欠けるのは、記事1件（`article`）とGitHub名（`profile`）だけ。
ほかの種類は、記事のない執筆者などで普通に出るため、戻さなくてよい。
Chromeウェブストアのアイテム（`item`）も、削除されたものなどで、全件なら約5,700件が普通に出る。

```shell
sqlite3 src/infra/zenn/results/zenn.db "UPDATE units SET status = NULL, fetched_at = NULL WHERE status = 'unavailable' AND kind IN ('article', 'profile')"
```

そのあと、同じ取得のコマンドを動かすと、戻した分を読み直す。
取得が最後まで終わったあとでも、同じ月のうちなら、読み直すのは戻した分と、そこから新しく見つかった分だけになる。

## 数を新しくしたいとき

データベースのファイルを消して、取得し直す。

| 新しくする数                                    | 消すファイル                                             |
| ----------------------------------------------- | -------------------------------------------------------- |
| Zennのいいねなど                                | `src/infra/zenn/results/zenn.db`                         |
| Qiitaのいいねなど                               | `src/infra/qiita/results/qiita.db`                       |
| dev.toのリアクションなど                        | `src/infra/dev-to/results/dev-to.db`                     |
| Stack Overflowの票など                          | `src/infra/stack-overflow/results/stack-overflow.db`     |
| Open Collectiveの返金                           | `src/infra/open-collective/results/open-collective.db`   |
| はてなブックマークの件数                        | `src/infra/hatena-bookmark/results/hatena-bookmark.db`   |
| Chrome拡張機能の利用者数など                    | `src/infra/chrome-web-store/results/chrome-web-store.db` |
| GitHubの、開き直されたIssueと、取り消された回答 | `src/infra/github/results/github.db`                     |

Zennは、最後まで終わった取得を始めた月（UTC）より後の月に同じコマンドを動かすと、ファイルを消さなくても全体（約6時間）を読み直す。そのときも、消された記事と外されたトピックは残るため、除きたいときはファイルを消す。
Chromeウェブストアも同じで、全体（約8時間半）を読み直す。`--target`を付けたときは、今の月（UTC）にまだ読んでいない拡張機能だけを読む。
月をまたいで終わった取得のあとに同じコマンドを動かしたときも、全体を読み直す。
dev.toとStack Overflowは、`--target`を付けると、今の月（UTC）にまだ読んでいないタグを読み直す。
dev.toは、前に読んでから1日ほど空けて読み直す。同じURLの古い応答がしばらく返り、先月末の記事が抜けることがあるため。
月を指定して読んだ分は、Qiita、dev.to、Stack Overflow、Open Collectiveのどれも、読み直さない。
はてなブックマークは、件数のある記事を読み直さない。
GitHubは、後の月を指定すると、前に読んだ時点からあとの分だけを読み足す。スター数の一覧と脆弱性の報告は、今の月（UTC）に読んでいなければ読み直す。

## クラウド環境で動かす

全件の取得は、Zennで約6時間、Qiitaで約16時間、Chromeウェブストアで約8時間半かかる。
Chromeウェブストアは約58GBを読むため、回線の速さで時間が変わる。約8時間半は毎秒約2MBのときの時間で、毎秒約0.6MBでは約24時間になる。
国を限って公開されているアイテムもあると考えられるため、全件の取得は、いつも同じ国から動かす。
クラウド環境で動かすときは、仕様書の[クラウド環境での全件取得](../../docs/specification/v0.3/main.ja.md#クラウド環境での全件取得)に従う。
