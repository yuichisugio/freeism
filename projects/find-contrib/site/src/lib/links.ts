/** 公開リポジトリと、サイトの中のリンク。 */
import { getRelativeLocaleUrl } from "astro:i18n";

import type { Locale } from "./locale.ts";

export const REPOSITORY_URL = "https://github.com/yuichisugio/freeism";
export const POINTS_URL = "https://points.freeism.app/";

/** 言語に応じた、ページのパス。 */
export const pagePath = (locale: Locale, path = "") => getRelativeLocaleUrl(locale, path);

/** 日英の両方のページを作るための、getStaticPathsの値。 */
export const localePaths = () => [
  { params: { locale: undefined }, props: { locale: "ja" as const } },
  { params: { locale: "en" }, props: { locale: "en" as const } },
];
