/** 公開リポジトリと、サイトの中のリンク。 */
import { getRelativeLocaleUrl } from "astro:i18n";

import type { Locale } from "./messages.ts";

export const REPOSITORY_URL = "https://github.com/yuichisugio/freeism";
export const RELEASES_URL = `${REPOSITORY_URL}/releases`;
/** 「点や判定の間違い」の、Issueの作成画面。 */
export const CORRECTION_ISSUE_URL = `${REPOSITORY_URL}/issues/new?template=08-ranking-correction.md`;
/** 「計算式の改善案」の、Issueの作成画面。 */
export const FORMULA_ISSUE_URL = `${REPOSITORY_URL}/issues/new?template=09-ranking-formula.md`;

export const LICENSE_URL = "https://creativecommons.org/licenses/by-sa/4.0/";
export const ECOSYSTEMS_URL = "https://ecosyste.ms";

/** 言語に応じた、ページのパス。 */
export const pagePath = (locale: Locale, path = "") => getRelativeLocaleUrl(locale, path);

/**
 * 個人の結果のパス。
 * 名前は#の後ろに置くので、サーバーへ送られない。
 */
export const userPath = (locale: Locale, login: string) =>
  `${pagePath(locale, "user")}#${encodeURIComponent(login)}`;

/** 日英の両方のページを作るための、getStaticPathsの値。 */
export const localePaths = () => [
  { params: { locale: undefined }, props: { locale: "ja" as const } },
  { params: { locale: "en" }, props: { locale: "en" as const } },
];
