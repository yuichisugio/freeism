import { screen, within } from "@testing-library/react";
import { HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { bodyOf, mockApi, problemResponse } from "../test/support/api-responses";
import { mockSignedIn } from "../test/support/msw-server";
import { pointHistoryItemFactory } from "../test/support/public-factories";
import { renderRoute } from "../test/support/render-route";
import { ownProfileFactory } from "../test/support/settings-factories";
import { resetViewport, setPhoneViewport } from "../test/support/viewport";

/**
 * ホームの、未ログインとログイン中の表示を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 * @see ./index.tsx
 */
describe("ホーム", () => {
  afterEach(resetViewport);

  it("未ログインでは、紹介と、検索・ログイン・ドキュメントへの導線を表示する", async () => {
    renderRoute("/");

    const main = await screen.findByRole("main");
    expect(within(main).getByRole("heading", { level: 1, name: /^貢献への評価を/ })).toBeTruthy();
    expect(within(main).getByText(/評価軸ごとに管理者が評価を登録し/)).toBeTruthy();
    expect(within(main).getByRole("link", { name: "検索する" }).getAttribute("href")).toBe(
      "/search",
    );
    expect(within(main).getByRole("button", { name: "ログイン" })).toBeTruthy();
    expect(
      within(main).getByRole("link", { name: "ドキュメントを読む" }).getAttribute("href"),
    ).toBe("/docs");
  });

  it("未ログインの英語では、英語の紹介を表示する", async () => {
    renderRoute("/", { language: "en" });

    const main = await screen.findByRole("main");
    expect(within(main).getByText(/Administrators register evaluations/)).toBeTruthy();
    expect(main.textContent).not.toMatch(/[ぁ-んァ-ン]/);
  });

  it("ログイン中は、評価軸ごとの金額と、稼働中の評価軸の交換・譲渡への導線と、最近の増減を表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/users/user_1", () => HttpResponse.json(bodyOf(ownProfileFactory.build())));
    mockApi("/users/user_1/history", () =>
      HttpResponse.json(bodyOf(pointHistoryItemFactory.buildList(20))),
    );
    renderRoute("/");

    const points = await screen.findByRole("table", { name: "ポイント" });
    const [, active, inactive] = within(points).getAllByRole("row");
    expect(
      within(active!)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["開開発ID：criterion_1", "100.5", "100.5", "200", "交換譲渡"]);
    expect(
      ["開発を交換", "開発を譲渡"].map((name) =>
        within(active!).getByRole("link", { name }).getAttribute("href"),
      ),
    ).toEqual([
      "/settings/exchange?source=criterion_1",
      "/settings/transfer?criterion=criterion_1",
    ]);
    expect(within(inactive!).getByText("停止中")).toBeTruthy();
    expect(within(inactive!).queryByRole("link", { name: "翻訳を交換" })).toBeNull();
    const history = await screen.findByRole("table", { name: "履歴" });
    expect(within(history).getAllByRole("row")).toHaveLength(1 + 5);
    expect(screen.getByRole("link", { name: "すべて見る" }).getAttribute("href")).toBe(
      "/settings/points?tab=history",
    );
  });

  it("スマートフォンの幅では、使える額と累計評価額を評価軸に添える", async () => {
    setPhoneViewport();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/users/user_1", () => HttpResponse.json(bodyOf(ownProfileFactory.build())));
    mockApi("/users/user_1/history", () => HttpResponse.json(bodyOf([])));
    renderRoute("/");

    const points = await screen.findByRole("table", { name: "ポイント" });
    expect(within(points).getByText("使える額 100.5・累計評価額 200")).toBeTruthy();
  });

  it("最近の増減の訂正から、履歴の画面の元の履歴へ移れる", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/users/user_1", () => HttpResponse.json(bodyOf(ownProfileFactory.build())));
    mockApi("/users/user_1/history", () =>
      HttpResponse.json(bodyOf(pointHistoryItemFactory.buildList(1, { isCorrection: true }))),
    );
    renderRoute("/");

    const link = await screen.findByRole("link", { name: "元の履歴を見る" });
    expect(link.getAttribute("href")).toMatch(/^\/settings\/points\?tab=history&entry=ledger_\d+$/);
  });

  it("ポイントがなければ、Accounts連携での受領を案内する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/users/user_1", () =>
      HttpResponse.json(
        bodyOf(ownProfileFactory.build({ points: { isPublic: false, items: [] } })),
      ),
    );
    renderRoute("/");

    expect(await screen.findByText(/まだポイントはありません。/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Accounts連携を開く" }).getAttribute("href")).toBe(
      "/settings/connections",
    );
  });

  it("退会済みのアカウントでAPIが403 ACCOUNT_CLOSEDを返すと、再開の画面へ移る", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/users/user_1", () => problemResponse(403, { code: "ACCOUNT_CLOSED" }));
    mockApi("/me/reopening/preview", () => HttpResponse.json(bodyOf({ points: [] })));
    const { router } = renderRoute("/");

    expect(await screen.findByRole("heading", { level: 1, name: "アカウントの再開" })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/account/reopen");
  });
});
