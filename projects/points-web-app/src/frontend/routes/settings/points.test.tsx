import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { bodyOf, mockApi, spyApiCredentials } from "../../test/support/api-responses";
import { mockSignedIn } from "../../test/support/msw-server";
import { pointHistoryItemFactory } from "../../test/support/public-factories";
import { renderRoute } from "../../test/support/render-route";
import { ownProfileFactory } from "../../test/support/settings-factories";

/**
 * 本人のポイント一覧・評価軸ごとの金額の公開設定・本人の履歴の画面を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開プロフィールと本人の設定画面
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント増減履歴
 * @see ./points.tsx
 */
describe("本人のポイントと履歴", () => {
  it("停止中の軸も含め、残高・累計評価額・使える額と、金額の公開設定を表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/users/user_1", () => HttpResponse.json(bodyOf(ownProfileFactory.build())));
    renderRoute("/settings/points");

    const panel = await screen.findByRole("tabpanel", { name: "ポイント" });
    const items = await within(panel).findAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[1]!.textContent).toContain("翻訳");
    expect(items[1]!.textContent).toContain("停止中");
    expect(items[1]!.textContent).toContain("-3");
    expect(
      (within(items[1]!).getByRole("switch", { name: "翻訳の残高を公開" }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(
      screen.getByText(
        "ポイント一覧を非公開にしているため、評価軸ごとの金額は公開プロフィールに表示されません。",
      ),
    ).toBeTruthy();
  });

  it("変えた評価軸の金額の公開設定だけを送る", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const profile = ownProfileFactory.build();
    const bodies = mockApi("/users/user_1", () => HttpResponse.json(bodyOf(profile)));
    renderRoute("/settings/points");

    await user.click(await screen.findByRole("switch", { name: "開発の累計評価額を公開" }));
    await user.click(screen.getByRole("button", { name: "保存" }));

    await screen.findByText("保存しました。");
    expect(bodies.filter((body) => "points" in body)).toEqual([
      {
        points: {
          items: [
            {
              evaluationCriterionId: "criterion_1",
              isBalancePublic: false,
              isEvaluationTotalPublic: true,
            },
          ],
        },
      },
    ]);
  });

  it("履歴のタブは本人の取得で表示し、受領日時・適用倍率・譲渡の相手も示す", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/users/user_1", () => HttpResponse.json(bodyOf(ownProfileFactory.build())));
    const historyBodies = mockApi("/users/user_1/history", () =>
      HttpResponse.json(
        bodyOf([
          pointHistoryItemFactory.build({
            kind: "TRANSFER",
            evaluationMonth: null,
            counterpartyUserId: "user_2",
            changes: [
              {
                evaluationCriterionId: "criterion_1",
                name: "開発",
                deltaAmount: "-10",
                firstLedgerEntryId: "ledger_t",
                receivedAt: "2026-11-02T03:04:00.000Z",
              },
            ],
          }),
          pointHistoryItemFactory.build({ kind: "EXCHANGE", exchangeMultiplier: "0.35" }),
        ]),
      ),
    );
    const credentialsOf = spyApiCredentials();
    renderRoute("/settings/points?tab=history&kind=TRANSFER");

    expect(await screen.findByText("適用倍率：0.35")).toBeTruthy();
    expect(screen.getByRole("link", { name: "user_2" }).getAttribute("href")).toBe(
      "/user-profile/user_2",
    );
    expect(screen.getByText("受領日時：2026/11/02 03:04 UTC")).toBeTruthy();
    expect(historyBodies[0]).toEqual({ page: 1, kind: "TRANSFER" });
    expect(credentialsOf("/users/user_1/history")).toEqual(["same-origin"]);
  });

  it("本人の履歴が0件なら、その旨を示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/users/user_1", () => HttpResponse.json(bodyOf(ownProfileFactory.build())));
    mockApi("/users/user_1/history", () => HttpResponse.json(bodyOf([])));
    const { router } = renderRoute("/settings/points");

    await user.click(await screen.findByRole("tab", { name: "履歴" }));

    expect(await screen.findByText("履歴はありません。")).toBeTruthy();
    await waitFor(() => expect(router.state.location.search).toEqual({ tab: "history" }));
  });
});
