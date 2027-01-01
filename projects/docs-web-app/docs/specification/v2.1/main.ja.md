# Freeism ドキュメントサイト設計

## 目的

`https://docs.freeism.app/` で、無料主義v3の日英仕様書とノートを公開し、全文検索できるようにする。

## 構成

- Blumeを使用し、日本語をroot locale、英語を `/en/` に置く。
- `projects/docs-web-app/src/` にあるMarkdownをcanonical sourceとする。
- `src/canonical-content-source.ts` からcanonical Markdownを読み込み、metadataやrouteは別設定で与える。canonical Markdownへfrontmatterを追加しない。
- `freeism.ja.md` と `freeism.en.md` は、既存の見出しとアンカーを保つため、それぞれ単一ページで公開する。
- `note.ja.md` と `note.en.md` は各言語のノートのページ（`/notes`、`/en/notes`）として読み込む。
- サイト内リンクは `blume validate --strict` で検査する。Mermaidの20図、raw HTML、表は、ビルドした画面で確認する。

## 確認用サイトの認証

`https://staging.docs.freeism.app/` は、静的ファイルを含むすべての要求にBasic認証を求める。
本番は、静的ファイルだけを配信する。
資格情報を登録する手順は、[AGENTS.md](../../../AGENTS.md#staging-basic-authentication) に書く。
