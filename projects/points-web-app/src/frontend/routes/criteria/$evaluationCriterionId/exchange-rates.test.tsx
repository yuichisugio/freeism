import { screen, within } from "@testing-library/react";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { bodyOf, mockQuery, spyApiCredentials } from "../../../test/support/api-responses";
import {
  evaluationCriterionFactory,
  exchangeRateFactory,
} from "../../../test/support/public-factories";
import { renderRoute } from "../../../test/support/render-route";

/**
 * 交換倍率の一覧の、方向の絞り込みと交換できない理由の表示を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸のプロフィール画面
 * @see ./exchange-rates.tsx
 */
describe("交換倍率の一覧", () => {
  it("URLの方向とページで公開の一覧を取得し、交換できない設定は理由とともに表示する", async () => {
    mockQuery("/evaluation-criteria/criterion_1", () =>
      HttpResponse.json(bodyOf(evaluationCriterionFactory.build({ id: "criterion_1" }))),
    );
    const bodies = mockQuery("/evaluation-criteria/criterion_1/exchange-rates", () =>
      HttpResponse.json(
        bodyOf([
          exchangeRateFactory.build(),
          exchangeRateFactory.build({
            target: { evaluationCriterionId: "criterion_3", name: "広報" },
            status: "DISABLED",
            exchangeAvailable: false,
            unavailableReasons: ["RATE_DISABLED", "TARGET_EXCHANGE_DISABLED"],
          }),
        ]),
      ),
    );
    const credentialsOf = spyApiCredentials();
    renderRoute("/criteria/criterion_1/exchange-rates?direction=SOURCE&page=2");

    expect(
      await screen.findByRole("heading", { level: 1, name: "「開発」の交換倍率" }),
    ).toBeTruthy();
    const items = within(await screen.findByRole("list", { name: "交換倍率" })).getAllByRole(
      "listitem",
    );
    expect(within(items[0]!).getByText("今は交換できます。")).toBeTruthy();
    expect(within(items[0]!).getByText("倍率：1.5 / 有効", { exact: false })).toBeTruthy();
    expect(within(items[1]!).getByText("この倍率の設定が無効です。")).toBeTruthy();
    expect(within(items[1]!).getByText("交換先の評価軸が交換を許可していません。")).toBeTruthy();
    expect(bodies[0]).toEqual({ page: 2, direction: "SOURCE" });
    expect(credentialsOf("/evaluation-criteria/criterion_1/exchange-rates")).toEqual(["omit"]);
  });
});
