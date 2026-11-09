import { createFileRoute } from "@tanstack/react-router";

import { NotFoundPage } from "../components/not-found-page";

/**
 * どの経路にも一致しないURLの画面。
 * SPAのシェルは子の経路を待ちの状態で出力するため、一致しないURLも子の経路として描き、hydrationでシェルと同じ木にする。
 * ルートの`notFoundComponent`で描くと、シェルとの不一致で文書全体を描き直し、描画前のスクリプトが付けた配色の属性が消える。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 * @see ../../shared/test/e2e/public-pages.test.ts
 */
export const Route = createFileRoute("/$")({
  component: NotFoundPage,
});
