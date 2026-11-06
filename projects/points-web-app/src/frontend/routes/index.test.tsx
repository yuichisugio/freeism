import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { problemResponse } from "../test/support/api-responses";
import { mockSignedIn, server } from "../test/support/msw-server";
import { renderRoute } from "../test/support/render-route";

/**
 * ホームの、未ログインとログイン中の表示を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 * @see ./index.tsx
 */
describe("ホーム", () => {
  it("未ログインでは、紹介と、検索・ログイン・ドキュメントへの導線を表示する", async () => {
    renderRoute("/");

    const main = await screen.findByRole("main");
    expect(within(main).getByRole("heading", { level: 1, name: "Freeism Points" })).toBeTruthy();
    expect(within(main).getByText(/貢献への評価をポイントとして記録する/)).toBeTruthy();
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
    expect(within(main).getByText(/records evaluations of contributions as points/)).toBeTruthy();
    expect(main.textContent).not.toMatch(/[ぁ-んァ-ン]/);
  });

  it("ログイン中は、残高一覧と、通知・受領・管理対象への導線を表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    server.use(
      http.all("/api/v1/me/point-balances", () =>
        HttpResponse.json({
          data: [
            {
              evaluationCriterionId: "c1",
              name: "開発",
              status: "ACTIVE",
              minimumUnit: "1",
              balance: "1234.5",
            },
            {
              evaluationCriterionId: "c2",
              name: "翻訳",
              status: "INACTIVE",
              minimumUnit: "1",
              balance: "-3",
            },
          ],
          meta: { requestId: "req_1" },
        }),
      ),
    );
    renderRoute("/");

    const items = await screen.findAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(["開発1,234.5", "翻訳停止中-3"]);
    const main = screen.getByRole("main");
    expect(
      ["通知を見る", "Accounts連携を開く", "管理対象を開く"].map((name) =>
        within(main).getByRole("link", { name }).getAttribute("href"),
      ),
    ).toEqual(["/notifications", "/settings/connections", "/settings/managed"]);
  });

  it("ログイン中は、通知の導線に未読の総数を示す", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    server.use(
      http.all("/api/v1/me/point-balances", () =>
        HttpResponse.json({ data: [], meta: { requestId: "req_1" } }),
      ),
      http.all("/api/v1/me/notifications", () =>
        HttpResponse.json({
          data: [],
          meta: {
            requestId: "req_1",
            page: 1,
            pageSize: 20,
            hasPrevious: false,
            hasNext: false,
            unreadCount: 2,
          },
        }),
      ),
    );
    renderRoute("/");

    const main = await screen.findByRole("main");
    expect(await within(main).findByText("未読の通知が2件あります。")).toBeTruthy();
  });

  it("ポイントがなければ、0件であることを表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    server.use(
      http.all("/api/v1/me/point-balances", () =>
        HttpResponse.json({ data: [], meta: { requestId: "req_1" } }),
      ),
    );
    renderRoute("/");

    expect(await screen.findByText("まだポイントはありません。")).toBeTruthy();
  });

  it("退会済みのアカウントでAPIが403 ACCOUNT_CLOSEDを返すと、再開の画面へ移る", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    server.use(
      http.all("/api/v1/me/point-balances", () => problemResponse(403, { code: "ACCOUNT_CLOSED" })),
      http.all("/api/v1/me/reopening/preview", () =>
        HttpResponse.json({ data: { points: [] }, meta: { requestId: "req_1" } }),
      ),
    );
    const { router } = renderRoute("/");

    expect(await screen.findByRole("heading", { level: 1, name: "アカウントの再開" })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/account/reopen");
  });
});
