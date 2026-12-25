import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { dataResponse, mockApi, pageResponse, problemResponse } from "../test/support/mock-api.ts";
import { mockAuth } from "../test/support/mock-auth.ts";
import { renderApp } from "../test/support/render-app.tsx";

const ACCOUNTS = [{ userId: "user-a", name: "青葉" }];

describe("ホーム", () => {
  it("未ログインでは、サービスの紹介とログインの入口を表示する", async () => {
    mockAuth();
    const { user } = await renderApp("/");

    await screen.findByRole("heading", { level: 1, name: "ポイントで競り、必要な人へ届ける" });
    await user.click(within(screen.getByRole("main")).getByRole("button", { name: "ログイン" }));
    expect(await screen.findByRole("dialog", { name: "ログイン" })).toBeTruthy();
  });

  it("連携ごとの残高と、再認可が必要な連携を表示する", async () => {
    mockAuth({ accounts: ACCOUNTS });
    mockApi("QUERY", "/me/notifications", () => pageResponse([], { unreadCount: 120 }));
    mockApi("QUERY", "/me/points-connections", () =>
      dataResponse([
        createConnection({ pointsConnectionId: "connection-1" }),
        createConnection({
          pointsConnectionId: "connection-2",
          providerDisplayName: "地域Points",
          isActive: false,
        }),
      ]),
    );
    mockApi("QUERY", "/me/points-connections/connection-1/balances", () =>
      dataResponse([
        {
          evaluationCriterionId: "criterion-1",
          name: "環境保全",
          status: "INACTIVE",
          minimumUnit: "0.01",
          balance: "123456789012345678901234567890.1234",
        },
      ]),
    );
    await renderApp("/");

    expect(await screen.findByText("123,456,789,012,345,678,901,234,567,890.1234")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "環境保全" })).toBeTruthy();
    expect(screen.getByText("最小単位 0.01 / 停止中")).toBeTruthy();
    expect(screen.getByRole("link", { name: "再認可する" }).getAttribute("href")).toBe(
      "/settings/points-connection",
    );
    const main = within(screen.getByRole("main"));
    expect(main.getByRole("link", { name: "通知（未読120件）" }).textContent).toContain("99+");
  });

  it("残高の取得に失敗した連携だけを、やり直せる", async () => {
    mockAuth({ accounts: ACCOUNTS });
    mockApi("QUERY", "/me/points-connections", () => dataResponse([createConnection()]));
    let isRecovered = false;
    mockApi("QUERY", "/me/points-connections/connection-1/balances", () =>
      isRecovered ? dataResponse([]) : problemResponse(409, "POINTS_LINK_REQUIRED"),
    );
    const { user } = await renderApp("/");

    const reload = await screen.findByRole("button", { name: "再読み込み" });
    expect(screen.getByRole("alert").textContent).toContain("Points連携");
    isRecovered = true;
    await user.click(reload);
    expect(await screen.findByText("この連携には、残高のある評価軸がありません。")).toBeTruthy();
  });
});

function createConnection(overrides: object = {}) {
  return {
    pointsConnectionId: "connection-1",
    providerId: "points-standard",
    providerDisplayName: "Freeism Points",
    pointsUserId: "points-user-1",
    isActive: true,
    ...overrides,
  };
}
