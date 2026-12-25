import type { Page } from "../../usecases/ports/page.ts";

/** 一覧と履歴の、1ページの表示件数。 */
const PAGE_SIZE = 20;

/**
 * 1ページ分を取り出す`limit`と`offset`を求める。
 * 次のページがあるかを`toPage()`で判定するため、1件多く取り出す。
 */
export function pageWindow(page: number): { limit: number; offset: number } {
  return { limit: PAGE_SIZE + 1, offset: (page - 1) * PAGE_SIZE };
}

/** `pageWindow()`で取り出した行から、1ページ分の結果を作る。 */
export function toPage<Item>(rows: readonly Item[], page: number): Page<Item> {
  return {
    items: rows.slice(0, PAGE_SIZE),
    page,
    pageSize: PAGE_SIZE,
    hasNext: rows.length > PAGE_SIZE,
  };
}
