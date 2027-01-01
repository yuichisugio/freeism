# docs-web-app 全面レビュー（2027-01-01）

## 結論

**修正が必要な指摘は15件です：C 0・H 1・M 5・L 9。** ほかに、方針の確認が必要なものが3件あります。

15件すべてを直しました。H-1、M-1〜M-4、L-1、L-2、L-9は[PR #34](https://github.com/yuichisugio/freeism/pull/34)で公開サイトに反映済みです。L-3〜L-6とL-8は、[PR #37](https://github.com/yuichisugio/freeism/pull/37)、L-7は[PR #40](https://github.com/yuichisugio/freeism/pull/40)で直しました。
M-5は[PR #32](https://github.com/yuichisugio/freeism/pull/32)、[PR #35](https://github.com/yuichisugio/freeism/pull/35)、[PR #36](https://github.com/yuichisugio/freeism/pull/36)でほぼ解消し、残りも[PR #40](https://github.com/yuichisugio/freeism/pull/40)で直しました。

公開を止めるべき問題と、認証を迂回できる問題は見つかりませんでした。
最も影響が大きかったのは H-1 です。4ページのうち3ページで、「Markdown としてコピー」が必ず失敗していました。

| ID | 要点 | 直す場所 | 状態 |
| --- | --- | --- | --- |
| H-1 | URLの末尾スラッシュの食い違いで、3ページのコピー・AI連携・現在地表示が壊れている | 独自ページ4つ、共通部品、配信設定、本文の読み込み | 修正済み |
| M-1 | 日本語本文の11項目が、リンクを押せないコードブロックとして表示される | `freeism.ja.md` | 修正済み |
| M-2 | Accounts仕様書へのリンク6か所が404になる | `freeism.ja.md`、`freeism.en.md` | 修正済み |
| M-3 | `lint`が必ず失敗し、`lint:fix`が論文名を書き換える | `.textlintrc`、`freeism.ja.md` | 修正済み |
| M-4 | 言語違いのページの関連付け（hreflang）と共有用画像（og:image）が全ページにない | 共通部品、`blume.config.ts` | 修正済み |
| M-5 | 英語版の本文が日本語版より古い | `freeism.en.md` | 修正済み |
| L-1 | ページ内リンクが切れても、CIとビルドが気付かない | `package.json` | 修正済み |
| L-2 | 英語のMarkdown版で、「日本語」のリンクが英語版を指す | `canonical-content-source.ts` | 修正済み |
| L-3 | 箇条書きの記号と字下げが崩れている | `freeism.ja.md`、`freeism.en.md` | 修正済み |
| L-4 | 外部リンクの切れ・混在・重複がある | `freeism.ja.md`、`freeism.en.md` | 修正済み |
| L-5 | ノートに旧用語「派生報酬」と、中身のない見出しが残っている | `note.ja.md`、`note.en.md` | 修正済み |
| L-6 | 「成立させる仕組みのまとめ」の一覧が、実際の見出しと合わない | `freeism.ja.md`、`freeism.en.md` | 修正済み |
| L-7 | タブのアイコンがBlumeの初期画像のまま | アイコンの追加 | 修正済み |
| L-8 | `AGENTS.md`の規約が実際の運用と違い、確認用サイトの手順へ辿れない | `AGENTS.md` | 修正済み |
| L-9 | 開発サーバーの起動中に、本文の編集が画面へ反映されない | `canonical-content-source.ts` | 修正済み |

## 対象と判定方法

- **いつ・何を**：2027-01-01に、`main`の`625c30fa`にある`projects/docs-web-app`の全ファイルを調べました。関係する3つのGitHub Actions、依存するBlume 2.3.2とHono 5.0.4の実装、公開中の2サイトも対象です。
- **どうやって**：画面、認証と配信、Markdownの変換、検索エンジン・AI向け出力、本文、CIと運用の6つの観点を、それぞれ別のエージェントが調べました。報告された候補は、呼び出し元と呼び出し先、依存先の実装、生成されたHTML、公開サイトの応答で照合し直しました。
- **修正と確認**：修正ごとに`test`、`check`、`lint`、`build`を実行し、生成したHTMLとブラウザの表示で結果を確かめました。PR #34の分は、配信後の公開サイトでも確かめました。
- **行番号**：修正済みの指摘のリンクは、修正前の版を指します。ほかの行番号は、今の本文のものです。

深刻度の基準は次のとおりです。

| 記号 | 基準 |
| --- | --- |
| C | 情報漏えい、認証の迂回、サイトの停止。すぐ直す |
| H | 公開中の主要な機能が、普通の操作で必ず壊れる |
| M | 読者か作業者に実害があるが、本文を読むことはできる |
| L | 影響が限られる。まとめて直せばよい |

### 確認したコマンドの結果

| コマンド | 修正前 | 修正後 |
| --- | --- | --- |
| `test` | 成功（3ファイル、10件） | 成功（3ファイル、10件） |
| `check` | 成功（14ファイル、エラー0） | 成功（14ファイル、エラー0、リンク切れ0） |
| `build` | 成功 | 成功 |
| `lint` | **失敗**（エラー12、警告261） | 成功（エラー0、警告261） |

## 修正が必要な指摘

### H-1 末尾スラッシュの食い違いで、3ページの機能が壊れている

**状態：修正済み。**

**どの操作で起きるか。** 読者が`/en/`、`/notes/`、`/en/notes/`のどれかを開くと、次のことが必ず起きます。日本語トップの`/`だけは正常です。

| 場所 | 起きること |
| --- | --- |
| 「Markdown としてコピー」 | 「コピーに失敗しました」と表示される |
| 「チャットで開く」 | AIに404のURL（`/notes/.md`など）を渡す |
| `<link rel="alternate" type="text/markdown">` | 404のURLを指す |
| サイドバー | 今いるページが強調されない |
| ページ下の「前へ・次へ」 | 表示されない |
| 構造化データ | `/en/`が、トップページではなく記事（`TechArticle`）になる |
| サイドバー、検索結果、sitemap、`llms.txt`のリンク | 開くたびに307の転送が1回入る |
| sitemapと正規URL（canonical） | `/en`と`/en/`で食い違う |

**なぜ起きるか。** Blumeはページのパスを末尾スラッシュなしで扱います。Markdown版のURLは`${route}.md`で組み立てます（Blumeの`src/components/layout/PageActions.astro` 63行）。
一方、この製品の[CanonicalDocPage.astro 69行](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/components/CanonicalDocPage.astro#L69)は、`route`に[/en/notes/](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/pages/en/notes.astro#L9)のようなスラッシュつきのパスを渡します。その結果、`/en/notes/.md`になります。
サイドバーと「前へ・次へ」も同じ`route`との完全一致で判定するため、同時に壊れます。

**他の場所で処理されていないか。** Blume側で`route`の末尾スラッシュを取り除く処理はありません。配信側も補いません。公開サイトの`/en/.md`、`/notes/.md`、`/en/notes/.md`は404で、`/en.md`と`/notes.md`は200でした。

**行った修正。**

1. [cloudflare.config.ts 30行](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/cloudflare.config.ts#L30)を`htmlHandling: "drop-trailing-slash"`にしました。Blumeの公式文書（`docs/02-deployment.mdx`）が、Cloudflare Workersで指定するよう書いている値です。
2. [index](../../src/pages/index.astro)、[notes](../../src/pages/notes.astro)、[en/index](../../src/pages/en/index.astro)、[en/notes](../../src/pages/en/notes.astro)の`publicPath`と`localePaths`を、`/en`、`/notes`、`/en/notes`にしました。
3. [canonical-content-source.ts 21行](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/canonical-content-source.ts#L21)の`(/en/)`を`(/en)`にしました。
4. [CanonicalDocPage.astro 47〜49行](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/components/CanonicalDocPage.astro#L47-L49)の正規URLを`new URL(publicPath, Astro.site).href`にしました。

**確認したこと。** 3ページで「Markdown としてコピー」を押すと、`/en.md`、`/notes.md`、`/en/notes.md`が200で読み込まれ、本文がコピーされました。現在地と「前へ・次へ」も表示され、正規URLとsitemapが一致しました。
Cloudflareのローカル実行環境では、`/en`、`/notes`、`/en/notes`が200を返しました。`/en/`などの古いURLは307で新しいURLへ移るため、find-contribなどからの既存のリンクは切れません。

### M-1 日本語本文の11項目がコードブロックになる

**状態：修正済み。**

**どの操作で起きるか。** 読者が`/`で「参考にしたいこと」の124〜133番と135番を読むと、説明と参考リンクが22個のコードブロックに分かれて表示されます。リンクは押せず、`[https://…](https://…)`という記号がそのまま見えます。英語版の同じ場所は正常です。

**なぜ起きるか。** [freeism.ja.md 8567〜8659行](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/freeism.ja.md#L8567-L8659)では、子の項目の字下げが足りません。`124. `のような3桁の番号は5文字あるので、子の行は5文字以上字下げする必要があります。足りない行は番号つきの項目から外れ、コードとして解釈されます。

**行った修正。** 該当する55行の字下げを1〜2文字深くしました。

**確認したこと。** 字下げによるコードブロックは22個から0個になり、リンクも押せるようになりました。

### M-2 Accounts仕様書へのリンク6か所が404になる

**状態：修正済み。**

**どの操作で起きるか。** 読者が本文の「Accounts v0.1 仕様書」を押すと、GitHubの404が開きます。

**なぜ起きるか。** リンク先は`…/specification/v0.1/main.md`ですが、実際のファイル名は`main.ja.md`です。前者は404、後者は200でした。

- 日本語：[1710行](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/freeism.ja.md#L1710)、[2331行](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/freeism.ja.md#L2331)、[2364行](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/freeism.ja.md#L2364)
- 英語：[1704行](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/freeism.en.md#L1704)、[2292行](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/freeism.en.md#L2292)、[2323行](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/freeism.en.md#L2323)

**行った修正。** 6か所の`main.md`を`main.ja.md`にしました。英語の3か所は、PR #32のマージ後の1712、2343、2374行です。

**確認したこと。** 新しいURLは200を返します。生成したHTMLに、古いURLは残っていません。

### M-3 `lint`が必ず失敗し、`lint:fix`が論文名を書き換える

**状態：修正済み。**

**どの操作で起きるか。** 作業者が[AGENTS.md 23行](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/AGENTS.md#L23)の指示どおりコミット前に`lint`を実行すると、変更内容と関係なく失敗します。そこで`lint:fix`を実行すると、論文の題名が書き換わります。エラーが6件残っていても終了コードは0なので、成功したように見えます。

`lint:fix`と同じ処理を写しに実行した結果の例です。

| 行 | 元 | 書き換え後 |
| --- | --- | --- |
| 8116 | `Brain Activity Classifiers` | `Brain アクティビティ Classifiers` |
| 8379 | `Using Tweet Analysis` | `Using ツイート Analysis` |

**なぜ起きるか。** エラー12件のうち4件は本文の直し漏れです。残りの8件は、伏せ字の「〇〇」、引用の「──」、英語の題名などを、ルールが誤って検出しています。
CIは`test`、`check`、`build`だけを実行するので、この状態に気付けません。

**行った修正。**

1. 本文を4か所直しました。

   | 行 | 修正 |
   | --- | --- |
   | [4435](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/freeism.ja.md#L4435) | 「無い時」を「無いとき」にする |
   | [5507](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/freeism.ja.md#L5507)、[8046](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/freeism.ja.md#L8046) | 「見れる」を「見られる」にする |
   | [7054](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/freeism.ja.md#L7054) | 箇条書きの末尾の「。」を取る |

2. [.textlintrc](../../.textlintrc)で、`ja-no-successive-word`に`"allow": ["〇", "─"]`を指定しました。`spellcheck-tech-word`、`abbr-within-parentheses`、`ja-no-space-around-parentheses`は`false`にしました。

CIは今も`lint`を実行しません。加えるかどうかは任意です。

**確認したこと。** `lint`は終了コード0になりました。`lint:fix`が変えるのは、英単語の前に空白を足す4行だけになりました（書き込みなしで確認）。

### M-4 hreflangとog:imageが全ページにない

**状態：修正済み。**

**どの操作で起きるか。** 誰かがSNSやチャットにURLを貼ると、画像のないカードになります。また、検索エンジンに日本語版と英語版の対応を伝えられません。検索結果への実際の影響は測っていません。

**なぜ起きるか。** Blumeの自動ページは、共通レイアウトに`localeAlternates`、`xDefault`、`ogImage`、`ogGenerated`を渡します。独自ページの[CanonicalDocPage.astro 52〜77行](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/components/CanonicalDocPage.astro#L52-L77)は、どれも渡していません。
共有用画像そのものは`/og/*.png`としてすでに公開されていますが、どのページからも使われていません。英語トップ用の画像の題名は「En」になっています。

**行った修正。** `RootLayout`に次を渡しました。`absolute`は`(path: string) => new URL(path, Astro.site).href`で、H-1の4の正規URLにも使っています。

```astro
localeAlternates={(contentRoute.hreflang ?? []).map((alternate) => ({
  hreflang: alternate.locale,
  href: absolute(alternate.path),
}))}
xDefault={absolute(localePaths.ja)}
ogImage={absolute(ogImagePath)}
ogGenerated={true}
```

あわせて[blume.config.ts](../../blume.config.ts)に`seo.og.titles`を加え、4ページの題名を指定しました。

**確認したこと。** 4ページすべてに`ja`、`en`、`x-default`と、正しい`og:image`が出力されました。画像は4枚とも1200×630で存在します。

### M-5 英語版の本文が日本語版より古い

**状態：修正済み。** [PR #32](https://github.com/yuichisugio/freeism/pull/32)で、冒頭の図の手順16を含む仕様・流れ・用語が日本語版とそろいました。[PR #35](https://github.com/yuichisugio/freeism/pull/35)で、「参考にしたいこと」の章の差も直りました。[PR #36](https://github.com/yuichisugio/freeism/pull/36)で、英語版だけにあった補足も整理されました。見出しの数と階層も一致しています（155個）。

最後まで日本語のままだった4か所の「家計研」は、正しい名前の「東北活性化研究センター」（Tohoku Regional Advancement Center）に直しました。

### L-1 ページ内リンクが切れても、CIとビルドが気付かない

**状態：修正済み。**

**どの操作で起きるか。** 作業者が見出しの名前を変えて目次を直し忘れると、切れたリンクがそのまま公開されます。今切れているリンクは0件ですが、過去に1件起きています。

**なぜ起きるか。** Blumeでページ内リンクを検査するのは`blume validate`だけです。`blume check`と`blume build`は検査しません。

**行った修正。** [package.json 8行](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/package.json#L8)を`"check": "blume check && blume validate --strict"`にしました。CIは`check`を実行しているので、そのまま検査されます。

**確認したこと。** 今の本文では成功します。複製で見出しを1つ改名すると、終了コード1で失敗しました。

### L-2 英語のMarkdown版で、「日本語」のリンクが英語版を指す

**状態：修正済み。**

**どの操作で起きるか。** 英語ページのMarkdown版（`/en.md`）を読む人やAIが「日本語」のリンクを開くと、英語版の`/en`へ移ります。画面上のリンクは正しく`/`を指します。

**なぜ起きるか。** Blumeは、英語ページのMarkdown版に書かれたサイト内リンクへ`/en`を付け足します。そのため`/`が`/en`になります。

**行った修正。** [canonical-content-source.ts 22行](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/canonical-content-source.ts#L22)の`(/)`を`(https://docs.freeism.app/)`にしました。

**確認したこと。** `/en.md`の「日本語」のリンクが`https://docs.freeism.app/`になりました。

### L-3 箇条書きの記号と字下げが崩れている

**状態：修正済み。**

**どの操作で起きるか。** 読者が該当箇所を読むと、`-`の記号がそのまま見えるか、子の項目が親と同じ段に並びます。番号つきの一覧が途中で切れる箇所もあります。

**なぜ起きるか。** 子の項目は、親の項目の文字が始まる位置まで字下げする必要があります。`2. `の子は3文字以上、`10. `の子は4文字以上です。足りない行は、親の子として扱われません。9388行と9409行は、`-`の後ろが改行しない空白なので、項目と認識されません。

| 症状 | 日本語 | 英語 |
| --- | --- | --- |
| 項目にならず、記号がそのまま見える | 2726、2728、8678、9388、9409行 | なし |
| 子の項目が、親と同じ段に並ぶ | 2160、2707〜2730、4774、4841〜4845、10447〜10454、10485、10490、10494〜10495、10559〜10585行 | 1384、4820、4887〜4891、5110〜5116、10506〜10512、10543行 |
| `- 1.`のように記号が二重になる | 9525〜9528行 | 9584〜9587行 |

行番号は、修正前の[日本語版](https://github.com/yuichisugio/freeism/blob/ef1a2d5367bb0726cb65f0b32aa186c9cde05516/projects/docs-web-app/src/freeism.ja.md)と[英語版](https://github.com/yuichisugio/freeism/blob/ef1a2d5367bb0726cb65f0b32aa186c9cde05516/projects/docs-web-app/src/freeism.en.md)のものです。

**行った修正。** 親の文字が始まる位置まで字下げし、特殊な空白を普通の空白に変えました。二重の記号は、番号のほうを取りました。

**確認したこと。** Markdownを解析し、本文とノートの4ファイルで、見た目の親子関係と解析結果がすべて一致しました。途切れた番号つきの一覧も0件です。

### L-4 外部リンクの切れ・混在・重複がある

**状態：修正済み。**

| 場所 | 状態 | 直したこと |
| --- | --- | --- |
| [日本語1312行](https://github.com/yuichisugio/freeism/blob/ef1a2d5367bb0726cb65f0b32aa186c9cde05516/projects/docs-web-app/src/freeism.ja.md#L1312)、[英語1308行](https://github.com/yuichisugio/freeism/blob/ef1a2d5367bb0726cb65f0b32aa186c9cde05516/projects/docs-web-app/src/freeism.en.md#L1308) | `vitalik.ca`に接続できない | 同じ記事が200を返す`vitalik.eth.limo`へ変えた |
| [英語8734行](https://github.com/yuichisugio/freeism/blob/cb6fe43064a7e2824ded9484bb3321b3b169a20a/projects/docs-web-app/src/freeism.en.md#L8734) | `technologyreview.jp/n/`が404 | PR #35で、日本語と同じ参考リンクになった |
| [英語8362行](https://github.com/yuichisugio/freeism/blob/cb6fe43064a7e2824ded9484bb3321b3b169a20a/projects/docs-web-app/src/freeism.en.md#L8362) | リンクの文字の中に、別の記事のURLが混ざっている | PR #35で、2つのリンクに分かれた |
| [英語6714〜6715行](https://github.com/yuichisugio/freeism/blob/cb6fe43064a7e2824ded9484bb3321b3b169a20a/projects/docs-web-app/src/freeism.en.md#L6714-L6715) | 同じリンクが2行続く | PR #35で、1行になった |

### L-5 ノートに旧用語と、中身のない見出しが残っている

**状態：修正済み。**

**観測。** コミット`66bd696d`で、本文の図の「派生報酬」は「貢献報酬」に変わりました。ノートの同じ図は「派生報酬」のままでした。

- 日本語：[note.ja.md](https://github.com/yuichisugio/freeism/blob/ef1a2d5367bb0726cb65f0b32aa186c9cde05516/projects/docs-web-app/src/note/note.ja.md) 5、56、69、88、194行
- 英語：[note.en.md](https://github.com/yuichisugio/freeism/blob/ef1a2d5367bb0726cb65f0b32aa186c9cde05516/projects/docs-web-app/src/note/note.en.md) 5、55、68、87、191行（`derivative reward`）
- `note.ja.md`の最後にある[雑メモ](https://github.com/yuichisugio/freeism/blob/ef1a2d5367bb0726cb65f0b32aa186c9cde05516/projects/docs-web-app/src/note/note.ja.md#L245)は、見出しだけで中身がない

**行った修正。** 用語を本文の「貢献報酬」と`contribution reward`にそろえ、見出しと目次も直しました。「雑メモ」と目次の行は、PR #36で消えました。

**確認したこと。** 日英のノートで、図が5つとも新しい用語で描画されました。変わった見出しへのリンクは、リポジトリのほかの場所にありません。

### L-6 「成立させる仕組みのまとめ」が、実際の見出しと合わない

**状態：修正済み。**

**観測。** [日本語2198〜2224行](https://github.com/yuichisugio/freeism/blob/ef1a2d5367bb0726cb65f0b32aa186c9cde05516/projects/docs-web-app/src/freeism.ja.md#L2198-L2224)と[英語2211〜2237行](https://github.com/yuichisugio/freeism/blob/ef1a2d5367bb0726cb65f0b32aa186c9cde05516/projects/docs-web-app/src/freeism.en.md#L2211-L2237)の一覧を、本文の見出しと比べました。

- 「名前で検知する仕組み」（日本語4229行）と「評価精度の高さを検証する仕組み」（同4462行）が一覧にない
- 「枠」と「汎用的な法律」、「常時預ける」と「互換性」「フォーク」の順番が、本文と違う
- [3954行](https://github.com/yuichisugio/freeism/blob/ef1a2d5367bb0726cb65f0b32aa186c9cde05516/projects/docs-web-app/src/freeism.ja.md#L3954)のリンクの文字は「GitHub APIデータ」だが、リンク先の見出しは「GitHub API」

**行った修正。** 日英の一覧に2項目を足し、本文の順に並べ替えました。3954行は見出しの名前に合わせました。

### L-7 タブのアイコンがBlumeの初期画像のまま

**状態：修正済み。**

**どの操作で起きるか。** 読者がDocsを開くと、ブラウザのタブにBlumeのアイコンが出ていました。Freeismのほかのサービスは、それぞれ独自のアイコンを持っています。

**行った修正。** [favicon.svg](../../public/favicon.svg)を置きました。Blumeが自動で見つけるので、設定は要りません。図柄は、Accounts・Markets・Points・find-contribと同じ「頭文字と黄色い点」の形で、文字は「D」です。

### L-8 `AGENTS.md`の規約が実際と違い、確認用サイトの手順へ辿れない

**状態：修正済み。**

**観測。**

- [AGENTS.md 27行](https://github.com/yuichisugio/freeism/blob/ef1a2d5367bb0726cb65f0b32aa186c9cde05516/projects/docs-web-app/AGENTS.md#L27)は、コミット文の例を英語の`Update Japanese Freeism doc`としていた。最近の履歴は、`docs(docs): …`のように種類と範囲をつけた日本語の形式になっている
- [AGENTS.md 11行](https://github.com/yuichisugio/freeism/blob/ef1a2d5367bb0726cb65f0b32aa186c9cde05516/projects/docs-web-app/AGENTS.md#L11)の`check`の説明に、L-1で加えたリンクの検査がなかった
- 確認用サイトのBasic認証の登録手順は、`projects/main-web-app/docs/v0.1.ja.md`だけにあった。docs側の文書からは、手順があることもわからない

**行った修正。** 27行と11行を実際に合わせました。認証の手順は、[AGENTS.md](../../AGENTS.md)の「Staging Basic Authentication」に、docsの分だけを書きました。

### L-9 開発サーバーの起動中に、本文の編集が反映されない

**状態：修正済み。**

**どの操作で起きるか。** 作業者が`pnpm --filter docs-web-app dev`で画面を見ながら本文やノートを編集しても、画面が変わりません。再起動が必要です。公開サイトには影響しません。

**なぜ起きるか。** Blumeは、読み込み元が`watch`を持つときだけ変更を監視します。[canonical-content-source.ts](https://github.com/yuichisugio/freeism/blob/625c30fa5c8f093832a96e451a5135a019f50a7a/projects/docs-web-app/src/canonical-content-source.ts#L50-L64)には`watch`がありません。

**行った修正。** 呼ばれていない`read()`と、そのための`documentByRef`を消し、`node:fs`の`watch`を使う次の処理を加えました。

```ts
watch: (onChange) => {
  const watcher = watch(new URL(".", import.meta.url), { recursive: true }, onChange);
  return () => watcher.close();
},
```

**確認したこと。** 修正前は、ノートを編集して45秒待っても反映されず、設定ファイルに触れると反映されました。修正後は、ノートの編集が数秒で反映されました。

## 方針の確認が必要なもの

不具合とは断定できないものと、標準機能の範囲を超えるものです。

### 判断1 スマートフォンで図の文字が約6〜8pxになる

**観測。** 幅390pxで、5つの図のうち4つが0.42〜0.52倍に縮み、文字が5.9〜8.3pxになります。拡大しないと読めません。
ただし、幅に収める動作は、`8ac61f73`（2026-12-31）で図の右端が切れる問題を直したときに選んだものです。

**勧める案。** 幅767px以下だけ等倍で表示し、図の枠の中で横に動かせるようにします。試したところ、文字は14〜16pxになり、ページ全体の横はみ出しは起きませんでした。全体を一目で見られなくなる点が引き換えです。

```css
@media (max-width: 767px) {
  .canonical-mermaid svg {
    max-width: none !important;
  }
}
```

### 判断2 検索結果を押すと、該当箇所ではなくページの先頭が開く

**観測。** 日本語トップは約34万pxの長いページです。「貢献度」で検索すると、Pagefindは見出しごとの結果を94件返します。しかしBlumeの検索画面はページ単位の結果だけを使うため、必ず先頭へ移ります。

**選べる案。**

1. 今のまま使い、ページ内検索（Cmd+F）で補う
2. 本文を章ごとのページに分ける。表示の重さも改善するが、大きな仕様変更になる
3. 検索画面を、見出しごとの結果を出せるPagefind公式の部品に差し替える。Blumeの標準の範囲を超えるので、承認が必要

今は1で十分と考えます。章を分ける予定があるなら、2で一緒に解消できます。

### 判断3 `robots.txt`がAIの学習を許可している

**観測。** Blumeの初期値で`ai-train=yes`が出力されています。無料主義を広く知ってもらう目的には合いますが、意図して選んだ記録は見つかりませんでした。このままでよければ、対応は要りません。

## 懸念として挙がったが、修正は不要なもの

現実の操作で困る場面が少ないもの、Blumeの標準の動作、証拠が足りないものです。

### 画面

| 懸念 | 不要と判断した理由 |
| --- | --- |
| 図が描かれるまで、元のMermaidのコードが一瞬見える（CLSは最大0.130） | 一度だけで、すぐ図に変わる |
| 検索結果の抜粋に、Mermaidのコードが混ざる | 検索はできる。判断2と一緒に考えればよい |
| 図に代替テキストがない | 図の前後の本文で内容を説明している。加えるとより良い |
| 言語を切り替えると、読んでいた位置を失う | 見出しのidが日英で違うため。Blumeの標準の動作 |
| 戻る操作で、表示位置が約2,300pxずれることがある | 約34万pxのページの中では小さい |
| 右の目次が、現在地に合わせて動かない | 強調はされる。Blumeの標準の動作 |
| 英語のURLで404になると、ヘッダーだけ日本語で表示される | 見出し・説明・ホームへの案内は英語に切り替わる。Blumeの標準の動作 |
| サイドバーの「Docs」が自分自身を別タブで開く | ほかのサービスと並べた一覧の一部で、害はない |
| stagingの「Docs」が本番へ移る | 確認作業をする人だけに影響する |
| Safariで、`#見出し`つきのURLの位置がずれる可能性 | **証拠が不十分**。Safariでは確かめていない |

### 配信と認証

| 懸念 | 不要と判断した理由 |
| --- | --- |
| `/_astro/*`が毎回確認される（`max-age=0`） | 変更がなければ304で済み、体感の差は小さい |
| CSPなどのセキュリティヘッダーがない | ログインも送信フォームもない静的サイトで、現実的な攻撃経路が見つからない |
| Basic認証に試行回数の制限がない | 守る対象は公開予定の文書。強いパスワードで足りる |
| 秘密情報が空文字だと、空の資格情報で通る | Honoの動作としては確認した。Cloudflareが空の登録を受け付けるかは**証拠が不十分**。手順どおりなら起きない |
| Basic認証の導入（12-29）以降、stagingの自動配信が一度も動いていない | 公開中のstagingは認証が効いている。次の配信で確かめられる |
| `dist/`がなくても`deploy:staging`が止まらない | 手順とCIでは、必ず先にビルドする |
| `smoke:production`は古い版でも成功し、`/`だけを見る | 配信の失敗は`cf deploy`の終了コードでわかる |
| `smoke:staging`は401だけを見る | 守られていることの確認が目的なので足りる |

### 検索エンジンとAI向けの出力

| 懸念 | 不要と判断した理由 |
| --- | --- |
| `llms.txt`に各ページの要約がない | 題名でわかる。`seo.description`を渡せば足せる |
| 構造化データに日付がなく、sitemapに更新日がない | 任意の項目 |
| 英語ページの共有用画像の副題が日本語になる | Blumeがサイト全体の説明文を使うため。題名と`og:description`は英語で出る |
| `SKILL.md`のContent-Typeが二重になる | Blumeの出力とCloudflareの組み合わせ。読み取りはできる |
| `openapi.json`の404の型の説明が、実際と違う | Blumeの出力。使っている人が見当たらない |

### 実装とCI

| 懸念 | 不要と判断した理由 |
| --- | --- |
| CIの対象パスに`.node-version`がない | 変えるのはまれで、ほかの変更と一緒に検証される |
| `footnote-order`がtextlint 16で働かない | 脚注を使っていない |
| 無効にした2つのtextlintの規則（`spellcheck-tech-word`、`abbr-within-parentheses`）が`devDependencies`に残っている | 動作に影響しない |
| `note.ja.md`が`lint`の対象外 | 試すとエラー2件だけ。加えてもよい |
| 見出しの数を確かめるテストの下限（140）が緩い | 章が丸ごと消える事故を見つける目的には足りる |
| 日英の同期を確かめるテストがない | 内容の一致は機械的に判定しにくい |
| 依存の版に`^`と固定が混ざっている | lockfileで固定されている |
| `package.json`の版が2.1.0のまま上がっていない | 公開するパッケージではない |

### 本文

| 懸念 | 不要と判断した理由 |
| --- | --- |
| 日本語2939行に「上記 OO％」という仮の数字がある | 数値が未定の構想として読める。決まったときに直せばよい |
| 日本語519行と523行が、ほぼ同じ文 | 見出しと補足で繰り返しているだけ |
| 論文のURLに、アクセス用の文字列（`casa-token`）が付いている（日本語7535、英語7576行） | 公開された検索結果に付く文字列で、秘密情報ではない。消すとより良い |
| 書籍のリンクがアフィリエイトのURL（日本語8180、英語8228行） | 意図したものかを確認できない。意図していなければ普通のURLへ変える |

### 検証で誤りとわかったもの

| 候補 | 誤りと判断した根拠 |
| --- | --- |
| 日本語の冒頭の図に、手順16がない | [315行](../../src/freeism.ja.md#L315)の矢印に手順15と16がある。欠けていたのは英語の図だけで、PR #32で解消した（M-5） |

## 問題がないと確認したもの

- **認証**：公開中のstagingは、調べた10個のURLすべてで401を返した。画像、検索データ、Markdown版も含む。HEADとOPTIONSも401。秘密情報が未登録なら500になり、中身は見えない
- **本番の構成**：本番の配信物に、認証用のWorkerは含まれない。秘密情報の混入もない
- **公開範囲**：`projects/docs-web-app/docs/`に置いた文書は公開されない。目印を入れた文書を置いてビルドし、`dist/`に含まれないことを確かめた
- **ページ内リンク**：4ページの915件すべてに行き先がある。idの重複もない
- **表示**：5つの図がすべて描画される。390px幅でも横にはみ出さない。コンソールのエラーは0件
- **Lighthouse**：アクセシビリティ、SEO、ベストプラクティスは100点
- **検索**：日本語と英語の索引は分かれている
- **計算例**：「貢献度の算出の仕組み」の例を計算し直し、本文の数値と一致した
- **型の検査**：11ファイルにわざと型エラーを入れ、`check`がすべて見つけた

## ドキュメントとコードの食い違い

見つけた食い違いは、次のとおりすべて直しました。

| 文書 | 食い違い | 対応 |
| --- | --- | --- |
| `AGENTS.md` 27行 | コミット文の例が、実際の日本語の形式と違う | L-8 |
| `AGENTS.md` 11行 | `check`の説明に、リンクの検査がない | L-8 |
| `AGENTS.md` 23行 | コミット前の`lint`が必ず失敗する | M-3 |
| Blumeの公式文書 | `drop-trailing-slash`の指定と、設定が違う | H-1 |

## 確かめていないこと

- SafariとFirefoxでの表示と、実機のスマートフォンでの操作
- 認証を通った後のstagingの画面（資格情報を使っていない）
- SNSでの共有カードの見え方と、検索順位への影響
- 外部リンクの全件の到達（確認したのは一部だけ。L-4のほかにも切れている可能性がある）
