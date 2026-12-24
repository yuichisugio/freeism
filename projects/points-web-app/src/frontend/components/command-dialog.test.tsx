import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { bodyOf, mockApi, spyApiCredentials } from "../test/support/api-responses";
import { mockSignedIn } from "../test/support/msw-server";
import { evaluationCriterionFactory, searchResultFactory } from "../test/support/public-factories";
import { renderRoute } from "../test/support/render-route";

/**
 * ヘッダーの検索と移動のダイアログの、開き方・検索・移動・キーボードの操作を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#検索のダイアログ
 * @see ./command-dialog.tsx
 */
describe("検索と移動のダイアログ", () => {
  it("Ctrl+Kで開き、入力前は検索の案内と移動の候補を表示して、選んだ画面へ移る", async () => {
    const user = userEvent.setup();
    const { router } = renderRoute("/terms");
    await screen.findByRole("banner");

    await user.keyboard("{Control>}k{/Control}");
    const dialog = await screen.findByRole("dialog", { name: "検索と移動" });
    expect(within(dialog).getByText(/名前かIDの一部を入力すると/)).toBeTruthy();
    const options = within(dialog).getAllByRole("option");
    // 未ログインでは、ログインが要る画面を候補に出さない。
    expect(options.map((option) => option.textContent)).toEqual([
      "ホーム",
      "検索",
      "ドキュメント",
      "利用規約",
      "プライバシーポリシー",
      "OSSライセンス",
    ]);
    await user.click(within(dialog).getByRole("option", { name: "ドキュメント" }));

    expect(router.state.location.pathname).toBe("/docs");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("入力が止まってから、ログイン中は本人のセッションで5件を検索し、上下のキーとEnterで選んだ結果のプロフィールへ移る", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const bodies = mockApi("/search", () =>
      HttpResponse.json(
        bodyOf([
          searchResultFactory.build({ type: "USER", id: "user_2", name: "開発者" }),
          searchResultFactory.build({ id: "criterion_1", name: "開発", editable: true }),
        ]),
      ),
    );
    mockApi("/evaluation-criteria/criterion_1", () =>
      HttpResponse.json(bodyOf(evaluationCriterionFactory.build({ id: "criterion_1" }))),
    );
    const credentialsOf = spyApiCredentials();
    const { router } = renderRoute("/terms");

    await screen.findByRole("button", { name: "アカウントのメニュー: 山田" });
    await user.click(screen.getByRole("button", { name: "検索" }));
    const dialog = await screen.findByRole("dialog", { name: "検索と移動" });
    await user.type(within(dialog).getByRole("searchbox", { name: "検索語" }), "開発");
    expect(await within(dialog).findByRole("option", { name: /開発者/ })).toBeTruthy();
    expect(within(dialog).getByText("管理者・編集可能")).toBeTruthy();
    expect(within(dialog).getByRole("option", { name: "「開発」の交換倍率" })).toBeTruthy();
    expect(
      within(dialog).getByRole("option", { name: "「開発」の検索結果をすべて見る" }),
    ).toBeTruthy();
    // 入力の途中の語では検索せず、止まった後の語だけを送る。
    expect(bodies).toEqual([{ q: "開発", pageSize: 5 }]);
    expect(credentialsOf("/search")).toEqual(["same-origin"]);

    // 入力欄にフォーカスを置いたまま、最初の結果から次の結果へ移って選ぶ。
    await user.keyboard("{ArrowDown}{Enter}");

    expect(router.state.location.pathname).toBe("/criteria/criterion_1");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("「検索結果をすべて見る」で、検索語を引き継いで検索の画面へ移る", async () => {
    const user = userEvent.setup();
    mockApi("/search", () => HttpResponse.json(bodyOf([])));
    const { router } = renderRoute("/terms");

    await user.click(await screen.findByRole("button", { name: "検索" }));
    const dialog = await screen.findByRole("dialog", { name: "検索と移動" });
    await user.type(within(dialog).getByRole("searchbox", { name: "検索語" }), "翻訳");
    expect(await within(dialog).findByText("該当する検索結果はありません。")).toBeTruthy();
    await user.click(
      within(dialog).getByRole("option", { name: "「翻訳」の検索結果をすべて見る" }),
    );

    expect(router.state.location.pathname).toBe("/search");
    expect(router.state.location.searchStr).toBe(`?q=${encodeURIComponent("翻訳")}`);
  });

  it("評価軸の結果の交換倍率を選ぶと、その評価軸の交換倍率の一覧へ移る", async () => {
    const user = userEvent.setup();
    mockApi("/search", () =>
      HttpResponse.json(bodyOf([searchResultFactory.build({ id: "criterion_1", name: "開発" })])),
    );
    mockApi("/evaluation-criteria/criterion_1", () =>
      HttpResponse.json(bodyOf(evaluationCriterionFactory.build({ id: "criterion_1" }))),
    );
    mockApi("/evaluation-criteria/criterion_1/exchange-rates", () => HttpResponse.json(bodyOf([])));
    const { router } = renderRoute("/terms");

    await user.click(await screen.findByRole("button", { name: "検索" }));
    const dialog = await screen.findByRole("dialog", { name: "検索と移動" });
    await user.type(within(dialog).getByRole("searchbox", { name: "検索語" }), "開発");
    await user.click(await within(dialog).findByRole("option", { name: "「開発」の交換倍率" }));

    expect(router.state.location.pathname).toBe("/criteria/criterion_1/exchange-rates");
  });
});
