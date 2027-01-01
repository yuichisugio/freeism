import { defineConfig } from "blume";
import { pagefind } from "blume/search";
import { custom } from "blume/sources";

import { canonicalContentSource } from "./src/canonical-content-source";

export default defineConfig({
  title: "Freeism Docs",
  description: "無料主義 v3 の日本語・英語ドキュメント",
  content: {
    pages: "src/pages",
    sources: [custom(canonicalContentSource)],
  },
  i18n: {
    defaultLocale: "ja",
    fallbackLocale: null,
    parser: "dot",
    locales: [
      { code: "ja", label: "日本語" },
      { code: "en", label: "English" },
    ],
    ui: {
      ja: {
        notFound: {
          suggestions: "ほかのページを探す",
          // 次の2つは英語の404でも切り替わらないため、言語によらない表記にする。
          sitemap: "sitemap.xml",
          llms: "llms.txt",
        },
      },
    },
  },
  navigation: {
    featured: [
      { label: "Freeism", href: "https://freeism.app/" },
      { label: "Docs", href: "https://docs.freeism.app/" },
      { label: "find-contrib", href: "https://contrib.freeism.app/" },
      { label: "Points", href: "https://points.freeism.app/" },
      { label: "Markets", href: "https://markets.freeism.app/" },
      { label: "Accounts", href: "https://accounts.freeism.app/" },
    ],
  },
  search: pagefind(),
  seo: {
    og: {
      logo: "/favicon.svg",
      titles: {
        "/": "無料主義 v3",
        "/en": "Freeism v3",
        "/notes": "無料主義のグラフ",
        "/en/notes": "Graph of Freeism",
      },
    },
  },
  deployment: {
    site: "https://docs.freeism.app",
  },
});
