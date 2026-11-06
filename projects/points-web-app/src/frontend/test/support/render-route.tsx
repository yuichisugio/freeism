import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";

import type { Language } from "../../i18n/language";
import { getRouter } from "../../router";
import { resetAuthSession } from "./auth-session";

/**
 * 実際の経路の一覧とRouterの設定で、指定したURLの画面をメモリ上の履歴で描画する。
 * `language`は、描画前のスクリプトが`<html lang>`へ反映した初期言語として扱う。
 * 全体の枠が`<html>`から描画するため、文書全体へ描画する。
 * ログインの状態は既定で未ログインとし、描画の前に`mockSignedIn()`で置き換える。
 * 経路の読み込みは非同期のため、テストでは`findBy*`で要素を待つ。
 * 取得の失敗の表示をすぐ確かめられるよう、取得の再試行だけを止め、ほかは画面と同じ既定を使う。
 * @see https://tanstack.com/query/latest/docs/framework/react/guides/testing#turn-off-retries
 */
export function renderRoute(path: string, { language = "ja" }: { language?: Language } = {}) {
  document.documentElement.lang = language;
  resetAuthSession();
  const router = getRouter();
  const { queryClient } = router.options.context;
  queryClient.setDefaultOptions({
    ...queryClient.getDefaultOptions(),
    queries: { ...queryClient.getDefaultOptions().queries, retry: false },
  });
  router.update({ ...router.options, history: createMemoryHistory({ initialEntries: [path] }) });
  return { ...render(<RouterProvider router={router} />, { container: document }), router };
}
