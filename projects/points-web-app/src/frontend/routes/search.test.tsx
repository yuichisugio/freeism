import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { bodyOf, mockQuery, problemResponse } from "../test/support/api-responses";
import { searchResultFactory } from "../test/support/public-factories";
import { renderRoute } from "../test/support/render-route";

/**
 * 検索の画面の、URLの条件・条件の変更・結果の表示を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#検索画面の一覧と絞り込み
 * @see ./search.tsx
 */
describe("検索の画面", () => {
  it("URLの検索語・種類・絞り込み・並び順・ページから条件を戻して検索する", async () => {
    const bodies = mockQuery("/search", () => HttpResponse.json(bodyOf([])));
    renderRoute(
      "/search?q=123&types=POINT_PACKAGE&status=ACTIVE&visibility=PRIVATE&permission=EDITABLE&sort=CREATED_AT_DESC&page=3",
    );

    expect(await screen.findByText("条件に合う結果はありません。")).toBeTruthy();
    expect(bodies[0]).toEqual({
      q: "123",
      types: ["POINT_PACKAGE"],
      statusFilter: "ACTIVE",
      visibilityFilter: "PRIVATE",
      permissionFilter: "EDITABLE",
      sort: "CREATED_AT_DESC",
      page: 3,
      pageSize: 20,
    });
    expect((screen.getByRole("searchbox", { name: "検索語" }) as HTMLInputElement).value).toBe(
      "123",
    );
    expect((screen.getByRole("checkbox", { name: "パッケージ" }) as HTMLInputElement).checked).toBe(
      true,
    );
  });

  it("結果の種類・名前・ID・状態のバッジと、評価軸の交換倍率・編集できる対象の管理画面への導線を表示する", async () => {
    mockQuery("/search", () =>
      HttpResponse.json(
        bodyOf([
          searchResultFactory.build({
            id: "criterion_1",
            name: "開発",
            isPublic: false,
            status: "INACTIVE",
            editable: true,
          }),
          searchResultFactory.build({ type: "USER", id: "user_1", name: "仮ユーザー" }),
        ]),
      ),
    );
    renderRoute("/search");

    const items = within(await screen.findByRole("list")).getAllByRole("listitem");
    expect(within(items[0]!).getByRole("link", { name: "開発" }).getAttribute("href")).toBe(
      "/criteria/criterion_1",
    );
    expect(within(items[0]!).getByText("非公開")).toBeTruthy();
    expect(within(items[0]!).getByText("停止中")).toBeTruthy();
    expect(within(items[0]!).getByText("管理者・編集可能")).toBeTruthy();
    expect(within(items[0]!).getByRole("link", { name: "交換倍率" }).getAttribute("href")).toBe(
      "/criteria/criterion_1/exchange-rates",
    );
    expect(within(items[0]!).getByRole("link", { name: "管理画面" }).getAttribute("href")).toBe(
      "/criteria/criterion_1/manage",
    );
    expect(within(items[1]!).getByRole("link", { name: "仮ユーザー" }).getAttribute("href")).toBe(
      "/user-profile/user_1",
    );
    expect(within(items[1]!).queryByRole("link", { name: "管理画面" })).toBeNull();
  });

  it("検索語や絞り込みを変えると、URLへ書いて最初のページから検索し直す", async () => {
    const user = userEvent.setup();
    const bodies = mockQuery("/search", () =>
      HttpResponse.json(bodyOf([searchResultFactory.build()], { page: 2, hasPrevious: true })),
    );
    const { router } = renderRoute("/search?q=a&page=2");

    await screen.findAllByRole("listitem");
    const input = screen.getByRole("searchbox", { name: "検索語" });
    await user.clear(input);
    await user.type(input, "開発{Enter}");
    await screen.findAllByRole("listitem");
    await user.click(screen.getByRole("checkbox", { name: "ユーザー" }));
    await screen.findAllByRole("listitem");

    expect([...new URLSearchParams(router.state.location.searchStr)]).toEqual([
      ["q", "開発"],
      ["types", "USER"],
    ]);
    expect(bodies.map((body) => [body.q, body.types, body.page])).toEqual([
      ["a", undefined, 2],
      ["開発", undefined, 1],
      ["開発", ["USER"], 1],
    ]);
  });

  it("検索の失敗は、0件と区別して失敗の内容と再読み込みを表示する", async () => {
    mockQuery("/search", () =>
      problemResponse(429, { code: "RATE_LIMITED" }, { "Retry-After": "5" }),
    );
    renderRoute("/search?q=a");

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "再読み込み" })).toBeTruthy();
    expect(screen.queryByText("条件に合う結果はありません。")).toBeNull();
  });

  it("絞り込みで既定の選択肢を選ぶと、その条件とページをURLから外して検索し直す", async () => {
    const user = userEvent.setup();
    const bodies = mockQuery("/search", () => HttpResponse.json(bodyOf([])));
    const { router } = renderRoute("/search?q=a&status=ACTIVE&page=2");

    await screen.findByText("条件に合う結果はありません。");
    await user.click(screen.getByRole("button", { name: /利用状態/ }));
    await user.click(await screen.findByRole("option", { name: "すべて" }));

    await expect.poll(() => router.state.location.search).toEqual({ q: "a" });
    expect(bodies.map((body) => [body.statusFilter, body.page])).toEqual([
      ["ACTIVE", 2],
      [undefined, 1],
    ]);
  });
});
