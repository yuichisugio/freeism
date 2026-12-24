import { useMediaQuery } from "@heroui/react";

/**
 * 画面の幅が、サイドバーを置ける広さか。
 * 境目は、Tailwind CSSの標準の`md`と同じ値とする。
 * 静的生成するページでは、hydrationの後に描く内容にだけ使う。
 */
export function useWideScreen(): boolean {
  return useMediaQuery("(min-width: 48rem)");
}

/**
 * サイドバーを除いた本文の幅が、表のすべての列を置ける広さか。
 * 境目は、Tailwind CSSの標準の`lg`と同じ値とする。
 */
export function useWideContent(): boolean {
  return useMediaQuery("(min-width: 64rem)");
}
