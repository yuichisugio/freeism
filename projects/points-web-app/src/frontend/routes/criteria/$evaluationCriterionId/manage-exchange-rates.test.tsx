import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { bodyOf, mockApi, problemResponse } from "../../../test/support/api-responses";
import { mockManagedCriterion } from "../../../test/support/manage-support";
import { exchangeRateFactory } from "../../../test/support/public-factories";
import { renderRoute } from "../../../test/support/render-route";

/**
 * この評価軸を交換先とする編集できる倍率と、交換元とする削除だけできる倍率の一覧を置き換える。
 */
function mockExchangeRates() {
  return mockApi("/evaluation-criteria/criterion_1/exchange-rates", () =>
    HttpResponse.json(
      bodyOf([
        exchangeRateFactory.build({
          source: { evaluationCriterionId: "criterion_2", name: "翻訳" },
          target: { evaluationCriterionId: "criterion_1", name: "開発" },
          multiplier: "2",
          version: 3,
          editable: true,
        }),
        exchangeRateFactory.build({
          source: { evaluationCriterionId: "criterion_1", name: "開発" },
          target: { evaluationCriterionId: "criterion_3", name: "デザイン" },
          editable: false,
        }),
      ]),
    ),
  );
}

/**
 * 評価軸の管理画面の、交換倍率のまとめての設定を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#交換する仕組みの係数を設定
 * @see ./manage.tsx
 */
describe("交換倍率の設定", () => {
  it("交換先として編集・交換元として削除・新しい方向の追加を、確認してからまとめて送る", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    const lists = mockExchangeRates();
    const updates = mockApi("/exchange-rates", () => HttpResponse.json(bodyOf({ results: [] })));
    renderRoute("/criteria/criterion_1/manage?tab=exchange-rates");

    const multiplier = await screen.findByLabelText("翻訳→開発の倍率");
    expect(screen.queryByLabelText("開発→デザインの倍率")).toBeNull();
    await user.clear(multiplier);
    await user.type(multiplier, "2.5");
    await user.click(
      within(screen.getByRole("radiogroup", { name: "翻訳→開発の状態" })).getByRole("radio", {
        name: "無効",
      }),
    );
    await user.click(screen.getByRole("switch", { name: "開発→デザインを削除" }));
    await user.click(screen.getByRole("button", { name: "交換倍率を追加" }));
    await user.type(screen.getByLabelText("追加1件目の相手の評価軸ID"), "criterion_4");
    await user.type(screen.getByLabelText("追加1件目の倍率"), "0.5");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    expect(
      within(confirmation)
        .getAllByRole("row")
        .slice(1)
        .map((row) =>
          within(row)
            .getAllByRole("cell")
            .map((cell) => cell.textContent),
        ),
    ).toEqual([
      ["1", "無効化", "翻訳（criterion_2） → 開発（criterion_1）", "2・有効", "2.5・無効"],
      ["2", "削除", "開発（criterion_1） → デザイン（criterion_3）", "1.5・有効", "—"],
      ["3", "作成", "criterion_4 → 開発（criterion_1）", "—", "0.5・有効"],
    ]);
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    expect(await screen.findByText("交換倍率を保存しました。")).toBeTruthy();
    expect(updates).toEqual([
      {
        items: [
          {
            operation: "SAVE",
            sourceEvaluationCriterionId: "criterion_2",
            targetEvaluationCriterionId: "criterion_1",
            multiplier: "2.5",
            status: "DISABLED",
            expectedVersion: 3,
          },
          {
            operation: "DELETE",
            sourceEvaluationCriterionId: "criterion_1",
            targetEvaluationCriterionId: "criterion_3",
            expectedVersion: 1,
          },
          {
            operation: "SAVE",
            sourceEvaluationCriterionId: "criterion_4",
            targetEvaluationCriterionId: "criterion_1",
            multiplier: "0.5",
            status: "ACTIVE",
            expectedVersion: null,
          },
        ],
      },
    ]);
    expect(lists[0]).toEqual({ page: 1 });
  });

  it("権限のない要素の失敗は、確認の何件目かで示す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    mockExchangeRates();
    mockApi("/exchange-rates", () =>
      problemResponse(403, { code: "PERMISSION_DENIED", itemIndexes: [0] }),
    );
    renderRoute("/criteria/criterion_1/manage?tab=exchange-rates");

    await user.click(await screen.findByRole("button", { name: "交換倍率を追加" }));
    await user.click(
      within(screen.getByRole("radiogroup", { name: "追加1件目の向き" })).getByRole("radio", {
        name: "この評価軸からほかの評価軸へ",
      }),
    );
    await user.type(screen.getByLabelText("追加1件目の相手の評価軸ID"), "criterion_9");
    await user.type(screen.getByLabelText("追加1件目の倍率"), "1");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    const alert = await within(confirmation).findByRole("alert");
    expect(alert.textContent).toContain("この操作を行う権限がありません。");
    expect(alert.textContent).toContain("対象：1件目");
  });

  it("変えた項目がなければ、確認へ進まずに案内する", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    mockExchangeRates();
    renderRoute("/criteria/criterion_1/manage?tab=exchange-rates");

    await user.click(await screen.findByRole("button", { name: "確認する" }));

    expect(await screen.findByText("変更した項目がありません。")).toBeTruthy();
  });
  it("確認では、削除する倍率の変更前と、追加する方向のこの評価軸の名前を示す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    mockExchangeRates();
    renderRoute("/criteria/criterion_1/manage?tab=exchange-rates");

    await user.click(await screen.findByRole("switch", { name: "開発→デザインを削除" }));
    await user.click(screen.getByRole("button", { name: "交換倍率を追加" }));
    await user.type(screen.getByLabelText("追加1件目の相手の評価軸ID"), "criterion_4");
    await user.type(screen.getByLabelText("追加1件目の倍率"), "0.5");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    const [, deletion, creation] = within(
      await screen.findByRole("region", { name: "内容の確認" }),
    ).getAllByRole("row");
    expect(within(deletion!).getAllByRole("cell")[3]!.textContent).toBe("1.5・有効");
    expect(creation!.textContent).toContain("criterion_4 → 開発（criterion_1）");
  });

  it("要素の項目の誤りは、確認の何件目のどの項目かで示す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    mockExchangeRates();
    mockApi("/exchange-rates", () =>
      problemResponse(422, {
        code: "VALIDATION_FAILED",
        errors: [{ field: "items.1.multiplier", code: "INVALID_AMOUNT", message: "Amount." }],
      }),
    );
    renderRoute("/criteria/criterion_1/manage?tab=exchange-rates");

    await user.click(await screen.findByRole("switch", { name: "開発→デザインを削除" }));
    await user.click(screen.getByRole("button", { name: "交換倍率を追加" }));
    await user.type(screen.getByLabelText("追加1件目の相手の評価軸ID"), "criterion_4");
    await user.type(screen.getByLabelText("追加1件目の倍率"), "0.5");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    expect((await within(confirmation).findByRole("alert")).textContent).toContain("2件目の倍率: ");
  });
  it("追加を外した後は、次の追加の最初の入力欄か、追加ボタンへフォーカスを移す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    mockExchangeRates();
    renderRoute("/criteria/criterion_1/manage?tab=exchange-rates");

    await user.click(await screen.findByRole("button", { name: "交換倍率を追加" }));
    await user.click(screen.getByRole("button", { name: "交換倍率を追加" }));
    await user.click(screen.getByRole("button", { name: "追加1件目を外す" }));
    expect(document.activeElement).toBe(
      within(screen.getByRole("radiogroup", { name: "追加1件目の向き" })).getByRole("radio", {
        checked: true,
      }),
    );
    await user.click(screen.getByRole("button", { name: "追加1件目を外す" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "交換倍率を追加" }));
  });
});
