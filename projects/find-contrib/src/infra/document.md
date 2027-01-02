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
  - GitHubのPR、Issue、Discussion、コミット、リリースなどの活動と、公開された脆弱性の報告
  - GitHub Sponsorsの支援
  - ライブラリのスター数、直接の依存、13のパッケージの管理ツールのダウンロード数
  - OpenAlexの文献と、文献どうしの引用
  - 世界のサービスのドメインの順位（Cloudflare RadarとCrUX）

## 必要なもの

- Node.js 22.23以上
- OpenAlexの取得だけは、`pnpm install`で入れる依存パッケージと、約40GBの空き
- サービスのトークンかキー。環境変数に入れる。

| 環境変数               | 要るとき                                                                                   | なくても読める範囲     |
| ---------------------- | ------------------------------------------------------------------------------------------ | ---------------------- |
| `GITHUB_TOKEN`         | いつも。権限は要らない。`gh`を使っていれば、`export GITHUB_TOKEN=$(gh auth token)`で渡せる | なし                   |
| `QIITA_TOKEN`          | 全期間。権限は`read_qiita`だけでよい                                                       | 1時間に60回まで        |
| `DEV_TO_API_KEY`       | `--target`を付けず、すべての記事を読むとき                                                 | タグを指定した記事     |
| `STACK_EXCHANGE_KEY`   | 1日に300回より多く読むとき。`reactjs`のように、1年の質問が3万件を超えるタグには必須        | 1日に300回まで         |
| `OPENCOLLECTIVE_TOKEN` | なくてもよい。あると、約7倍の速さで読める                                                  | すべて。7秒に1回で読む |
| `CLOUDFLARE_API_TOKEN` | サービスの順位を読むとき。権限は、アカウントの`Radar`の読み取りだけでよい                  | なし                   |

## 使い方

コマンドは、`projects/find-contrib`で動かす。

1. サービスのデータを取得する。
   - Zenn：最初は`--all`で読む。特定のOSSを評価するときは、`--target`を付けて、`zennTopics`のトピックも読む。
   - Qiita：月ごとに読める。1か月分は、トークンがあれば約4分、なければ約3時間かかる。
   - dev.to：月ごとに読める。1か月分は約5〜7分かかる。`--target`を付けると、期間によらず、`devToTags`のタグの全期間を読む。
   - Stack Overflow：月ごとに読める。1か月分は約1分かかる。`--target`を付けると、期間によらず、`stackOverflowTags`のタグの全期間を読む。質問の少ないタグなら、1つで約20秒かかる。
   - Open Collective：月ごとに読める。1か月分は約5分、全期間は3〜4時間かかる。`--target`を付けると、`openCollective`の寄付先だけを読む。1つの寄付先の1か月分なら、約10秒で終わる。
   - Chromeウェブストア：最初は`--all`で読む。`--target`を付けると、`chromeExtensions`の拡張機能だけを読む。拡張機能の公開者として登録している人は、動かす前にデベロッパー契約の4.4.2を確かめる。
   - GitHub：`--target`を付けると、`repositories`と`translations`のリポジトリだけを読む。Honoなら、1か月分は約1分20秒かかる。`--min-stars`を付けると、その数以上のスターが付いたすべてのリポジトリを読む。時間は[スター数ごとの目安](../../docs/specification/v0.3/main.ja.md#スター数ごとの目安)を見て、大きい数から始める。
   - GitHub Sponsors：`--target`を付けると、`repositories`の所有者と、リポジトリが載せている支援先を読む。付けなければ、支援を受け取れるすべてのアカウントを読む。毎月1回動かす。終わった支援は、いつまで続いたかが分からないため。
   - スター数と依存、ダウンロード数：[ライブラリの点](../calc-contrib/library-score/document.md)に使う。`--target`は必須。
   - OpenAlex：いつも全件を読む。約40分かかる。`--files 20`を付けると、20ファイルだけで試せる。[論文の影響度](../calc-contrib/paper-openalex/document.md)に使う。
   - サービスの順位：月ごとに読む。1か月分は1分かからない。[サービスの点](../calc-contrib/service-score/document.md)に使う。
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
   node src/infra/github-sponsors/fetch.ts --target target.json
   node src/infra/github-dependencies/fetch.ts --target target.json
   node src/infra/package-registry/fetch.ts --month 2026-11 --target target.json
   node src/infra/openalex/fetch.ts --all
   node src/infra/service-ranking/fetch.ts --month 2026-11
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
   - [GitHubでの活動](../calc-contrib/code-github/document.md)
   - [GitHub Sponsorsの支援](../calc-contrib/sponsor-github/document.md)
   - [GitHubの脆弱性の報告](../calc-contrib/vulnerability-github/document.md)
   - [GitHubの翻訳](../calc-contrib/translation-github/document.md)
   - [ライブラリの点](../calc-contrib/library-score/document.md)と、[依存先への分配](../calc-contrib/library-distribution/document.md)
   - [論文の影響度](../calc-contrib/paper-openalex/document.md)
   - [サービスの点](../calc-contrib/service-score/document.md)。トークンの用意と、取得のコマンドも書く。

   ```shell
   node src/calc-contrib/article-zenn/main.ts --month 2026-11
   node src/calc-contrib/article-qiita/main.ts --month 2026-11
   node src/calc-contrib/article-dev-to/main.ts --month 2026-11 --target target.json
   node src/calc-contrib/answer-stack-overflow/main.ts --month 2026-11
   node src/calc-contrib/sponsor-open-collective/main.ts --month 2026-11
   node src/calc-contrib/admin-open-collective/main.ts --month 2026-11
   node src/calc-contrib/extension-chrome-web-store/main.ts --all
   node src/calc-contrib/code-github/main.ts --month 2026-11 --target target.json
   node src/calc-contrib/sponsor-github/main.ts --month 2026-11 --target target.json
   node src/calc-contrib/vulnerability-github/main.ts --month 2026-11
   node src/calc-contrib/translation-github/main.ts --month 2026-11 --target target.json
   ```

4. 必要なら、合算する。詳しくは、[合算の使い方](../calc-contrib/combine/document.md)に書く。

   ```shell
   node src/calc-contrib/combine/main.ts src/calc-contrib/article-zenn/results/{実行日時}/result.jsonl src/calc-contrib/article-qiita/results/{実行日時}/result.jsonl
   ```

期間と対象のファイルの書き方は、仕様書の[共通の引数](../../docs/specification/v0.3/main.ja.md#共通の引数)と[対象の指定](../../docs/specification/v0.3/main.ja.md#対象の指定)にある。

## 取得済みのデータを取り込む

ほかのスクリプトで途中まで取得したCSVや、Stack Overflowの公式のデータダンプがあれば、データベースに入れて、残りだけを取得できる。
`--fetched-at`には、CSVの中身の取得を始めた日時か、ダンプが公開された日を渡す。

```shell
node src/infra/zenn/import.ts --articles zenn_articles_all.csv --books zenn_books.csv --scraps zenn_scraps.csv --fetched-at 2026-12-30T10:54:00+09:00
node src/infra/qiita/import.ts --articles articles.csv --authors authors.csv --fetched-at 2026-12-30T23:00:00+09:00
node src/infra/chrome-web-store/import.ts --items items_basic.csv --unavailable unavailable_ids.csv --fetched-at 2026-12-30T22:59:00+09:00
node src/infra/open-collective/import.ts --transactions oc_transactions.csv --accounts oc_accounts.csv --fetched-at 2026-12-31T20:17:00+09:00
node src/infra/stack-overflow/import.ts --archive stackoverflow.com.7z --fetched-at 2026-10-06
```

| サービス           | 取り込みの時間                       | 取り込んだあとの残りの読み方                                                                       |
| ------------------ | ------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Zenn               | 約15秒                               | 記事はそのまま評価できる。トピックとGitHub名は、`node src/infra/zenn/fetch.ts --all`               |
| Qiita              | 1か月につき1回の通信。51か月で約1分  | 飛ばした月と残りの月を、`node src/infra/qiita/fetch.ts --all`                                      |
| Chromeウェブストア | 約20秒                               | 評価の前に、`node src/infra/chrome-web-store/fetch.ts --all`                                       |
| Open Collective    | 1か月につき1回の通信。全期間で約16分 | 飛ばした月と管理者を、`node src/infra/open-collective/fetch.ts --month {月}`                       |
| Stack Overflow     | 約35分。メモリを約5GB使う            | ダンプの最後の日から後を、`node src/infra/stack-overflow/fetch.ts --from {表示された月} --to {月}` |

- Stack Overflowを除いて、取り込みは、`fetch.ts`で取得を始める前に行う。始めたあとは、Zennは取り込めず、ChromeウェブストアはCSVより後に始めた取得があると取り込めない。Qiitaは、途中まで読んだ月の数がCSVの古い数に戻る。取得した分を捨ててよければ、`results`のファイルを消してから取り込む。
- 取り込む範囲と、CSVにない項目の扱いは、仕様書の[取得済みのデータの取り込み](../../docs/specification/v0.3/main.ja.md#取得済みのデータの取り込み)に書く。

## 利用者の操作が要るサービスを、全件そろえる

Qiita、dev.to、Stack Overflowは、アカウントの持ち主の操作が要る。
トークンとキーは、ターミナルで次のように入れる。入力した文字は画面に出ず、そのターミナルを閉じると消える。

```shell
read -rs QIITA_TOKEN && export QIITA_TOKEN
```

長い取得は、`caffeinate -i`を付けて、パソコンのスリープを止める。

### Qiita

1. ほかの場所で動いているQiitaの取得を止める。1時間に1,000回までの回数を分け合うため。
2. Qiitaにログインして、<https://qiita.com/settings/tokens/new?read_qiita=1&description=find-contrib>を開き、権限が`read_qiita`だけになっていることを確かめて発行する。
3. 環境変数の`QIITA_TOKEN`に入れて、取得する。約16時間かかる。

   ```shell
   caffeinate -i node src/infra/qiita/fetch.ts --all
   ```

   CSVから取り込んだ月は、ほとんどの執筆者のGitHub名が空になっている。ほかのサービスの点と合算するときは、`--refresh {今日の日付}`を付けて読み直す。

4. 終わったら、はてなブックマークの件数を取得する。まだ読んでいない約118万件で、約20時間かかる。トークンは要らない。

   ```shell
   caffeinate -i node src/infra/hatena-bookmark/fetch.ts --service qiita --all
   ```

### dev.to

1. <https://dev.to/enter>でログインする。
2. <https://dev.to/settings/extensions>のいちばん下の「DEV Community API Keys」で、「Generate a new Key」の「Description」に`find-contrib`と書き、「Generate API Key」を押す。
3. 環境変数の`DEV_TO_API_KEY`に入れて、新しい1か月と、古い1か月を読めるかを確かめる。

   ```shell
   node src/infra/dev-to/fetch.ts --month 2026-12
   node src/infra/dev-to/fetch.ts --month 2018-01
   ```

4. 読めたら、残りを取得する。

   ```shell
   caffeinate -i node src/infra/dev-to/fetch.ts --from 2015-01 --to 2026-12
   ```

はてなブックマークは、dev.toの記事にはほとんど付かないため、評価に`--without-bookmarks`を付ければ取得しなくてよい。

### Stack Overflow

1. <https://stackoverflow.com>にログインし、右上の自分のアイコンから設定（Settings）を開き、左の一覧の「Data dump access」を選ぶ。
2. 表示される同意の文を読み、自分の使い方に合っていれば同意する。
3. `stackoverflow.com.7z`（68.9GB）をダウンロードする。
4. ダンプを取り込む。`--fetched-at`には、ダンプが公開された日を書く。

   ```shell
   caffeinate -i node src/infra/stack-overflow/import.ts --archive ~/Downloads/stackoverflow.com.7z --fetched-at 2026-10-06
   ```

   約35分かかり、データベースは約8GBになる。途中で止めると、次は最初から読む。終わったら、ダンプのファイルは消してよい。

5. ダンプの最後の日から後を取得する。キーは要らない。最初の月は、取り込みの終わりに表示される。

   ```shell
   node src/infra/stack-overflow/fetch.ts --from 2026-09 --to 2026-12
   ```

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

取得のコマンドに`--refresh {日付}`を付けると、指定した期間のうち、その日付より前に読んだものだけを読み直す。
全部を取り直す必要はない。途中で止めても、同じコマンドで残りを読む。

```shell
node src/infra/zenn/fetch.ts --month 2026-11 --refresh 2027-01-05
node src/infra/qiita/fetch.ts --month 2026-11 --refresh 2027-01-05
node src/infra/hatena-bookmark/fetch.ts --service zenn --month 2026-11 --refresh 2027-01-05
```

かかる時間は、仕様書の[読み直しの時間](../../docs/specification/v0.3/main.ja.md#読み直しの時間)に、読み直す範囲は[数の読み直し](../../docs/specification/v0.3/main.ja.md#数の読み直し)に書く。

- 消された記事などは、前の数のまま残る。除きたいときは、`results`のデータベースを消して取得し直す。
- 同じ日に2回読み直すときは、`2027-01-05T15:00`のように時刻も書く。
- dev.toは、前に読んでから1日ほど空ける。同じURLの古い応答がしばらく返り、記事が抜けることがあるため。

ZennとChromeウェブストアは、`--refresh`を付けずに`--all`で動かしても、最後まで終わった取得を始めた月（UTC）より後の月なら、全体を読み直す。
`--target`を付けたdev.to、Stack Overflow、Chromeウェブストアは、今の月（UTC）にまだ読んでいないタグと拡張機能を読み直す。
GitHubは、後の月を指定すると、前に読んだ時点からあとの分を読み足す。

## クラウド環境で動かす

全件の取得は、Zennで約6時間、Qiitaで約16時間、Chromeウェブストアで約8時間半かかる。
Chromeウェブストアは約58GBを読むため、回線の速さで時間が変わる。約8時間半は毎秒約2MBのときの時間で、毎秒約0.6MBでは約24時間になる。
国を限って公開されているアイテムもあると考えられるため、Chromeウェブストアの全件の取得は、いつも同じ国から動かす。
クラウド環境で動かすときは、仕様書の[クラウド環境での全件取得](../../docs/specification/v0.3/main.ja.md#クラウド環境での全件取得)に従う。
