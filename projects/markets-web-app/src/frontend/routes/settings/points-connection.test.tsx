import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse } from "msw/http";
import { describe, expect, it } from "vite-plus/test";

import type { PointsConnection } from "../../../shared/contracts/points-connections.ts";
import { saveReturnPath } from "../../auth/return-path.ts";
import { dataResponse, mockApi, mockRoute, problemResponse } from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { recordPageLoads, renderApp } from "../../test/support/render-app.tsx";

const ACTIVE: PointsConnection = {
  pointsConnectionId: "connection-a",
  providerId: "points-main",
  providerDisplayName: "公式のPoints",
  pointsUserId: "points-user-a",
  isActive: true,
};
const INACTIVE: PointsConnection = {
  pointsConnectionId: "connection-b",
  providerId: "points-community",
  providerDisplayName: "コミュニティのPoints",
  pointsUserId: "points-user-b",
  isActive: false,
};

/** 連携の一覧と接続先のAPI。戻り値は、連携の開始の要求と、画面全体の移動先。 */
function mockConnections(connections: PointsConnection[]) {
  mockAuth({ accounts: [{ userId: "user-a", name: "青葉" }] });
  mockApi("QUERY", "/me/points-connections", () => dataResponse(connections));
  mockApi("QUERY", "/me/points-connections/:id/balances", () => dataResponse([]));
  mockApi("QUERY", "/points-providers", () =>
    dataResponse(
      [ACTIVE, INACTIVE].map(({ providerId, providerDisplayName }) => ({
        providerId,
        providerDisplayName,
        acceptsNewAuctions: true,
      })),
    ),
  );
  const links = mockRoute("POST", "/api/auth/link-social", () =>
    HttpResponse.json({ url: "https://points.example/authorize", redirect: true }),
  );
  return { links, loads: recordPageLoads() };
}

const findConnection = async (name: string) =>
  within(await screen.findByRole("article", { name: new RegExp(name) }));

const CALLBACKS = {
  callbackURL: "/settings/points-connection?linkResult=LINKED",
  errorCallbackURL: "/settings/points-connection",
};

describe("Points連携の設定", () => {
  it("接続先とPoints名義の組ごとに、状態・ユーザーID・連携のIDを示す", async () => {
    mockConnections([ACTIVE, INACTIVE]);
    const { user } = await renderApp("/settings/points-connection");
    const active = await findConnection("公式のPoints");
    expect(active.getByText("連携中")).toBeTruthy();
    expect(active.getByText("points-user-a")).toBeTruthy();
    expect(active.getByText("connection-a")).toBeTruthy();
    expect(active.queryByRole("button", { name: /再認可/ })).toBeNull();

    await user.click(active.getByRole("button", { name: "連携のIDをコピー" }));
    expect(await active.findByText("コピーしました。")).toBeTruthy();
    expect(await navigator.clipboard.readText()).toBe("connection-a");

    const inactive = await findConnection("コミュニティのPoints");
    expect(inactive.getByText("再認可が必要")).toBeTruthy();
    expect(inactive.queryByRole("button", { name: /解除/ })).toBeNull();
  });

  it("許可する内容を説明し、選んだ接続先との連携を始める", async () => {
    const { links, loads } = mockConnections([]);
    const { user } = await renderApp("/settings/points-connection");
    expect(await screen.findByText("連携しているPoints名義はありません。")).toBeTruthy();
    expect(screen.getByText("points:read")).toBeTruthy();
    expect(screen.getByText("points:edit")).toBeTruthy();

    await user.click(await screen.findByRole("button", { name: /接続先/ }));
    await user.click(await screen.findByRole("option", { name: "コミュニティのPoints" }));
    await user.click(screen.getByRole("button", { name: "Pointsへ進む" }));
    await waitFor(() => expect(loads).toEqual(["https://points.example/authorize"]));
    expect(links[0]!.body).toMatchObject({ provider: "points-community", ...CALLBACKS });
  });

  it("無効な連携は、同じ接続先で再認可する", async () => {
    const { links } = mockConnections([INACTIVE]);
    const { user } = await renderApp("/settings/points-connection");
    const inactive = await findConnection("コミュニティのPoints");
    await user.click(inactive.getByRole("button", { name: "再認可する" }));
    await waitFor(() => expect(links).toHaveLength(1));
    expect(links[0]!.body).toMatchObject({ provider: "points-community", ...CALLBACKS });
  });

  it("接続先が応答せず始められなければ、一時的に利用できないと案内する", async () => {
    mockConnections([INACTIVE]);
    mockRoute("POST", "/api/auth/link-social", () =>
      HttpResponse.json({ code: "DEPENDENCY_UNAVAILABLE", message: "x" }, { status: 503 }),
    );
    const { user } = await renderApp("/settings/points-connection");
    const inactive = await findConnection("コミュニティのPoints");
    await user.click(inactive.getByRole("button", { name: "再認可する" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Pointsを一時的に利用できません。",
    );
  });

  it("残高を取得できなければ、連携を残したまま、一時的に利用できないと案内する", async () => {
    mockConnections([ACTIVE]);
    mockApi("QUERY", "/me/points-connections/:id/balances", () =>
      problemResponse(503, "DEPENDENCY_UNAVAILABLE"),
    );
    await renderApp("/settings/points-connection");
    const active = await findConnection("公式のPoints");
    // 取得の失敗は、2回まで再試行してから示す。
    expect(
      await active.findByText(/Pointsを一時的に利用できません。/, undefined, { timeout: 5000 }),
    ).toBeTruthy();
    expect(active.getByText("連携中")).toBeTruthy();
  });

  it("残高の取得で認可の失効が分かったら、再認可へ案内する", async () => {
    const { links } = mockConnections([ACTIVE]);
    mockApi("QUERY", "/me/points-connections/:id/balances", () =>
      problemResponse(403, "POINTS_LINK_REQUIRED"),
    );
    const { user } = await renderApp("/settings/points-connection");
    const connection = await findConnection("公式のPoints");
    await user.click(await connection.findByRole("button", { name: "再認可する" }));
    await waitFor(() => expect(links).toHaveLength(1));
    expect(connection.getByText("再認可が必要")).toBeTruthy();
    expect(connection.queryByText("連携中")).toBeNull();
  });

  it("確認してから解除し、完了の案内へフォーカスを移す", async () => {
    mockConnections([ACTIVE]);
    const deletions = mockApi("DELETE", "/me/points-connections/:id", () => {
      mockApi("QUERY", "/me/points-connections", () =>
        dataResponse([{ ...ACTIVE, isActive: false }]),
      );
      return new HttpResponse(null, { status: 204 });
    });
    const { user } = await renderApp("/settings/points-connection?linkResult=LINKED");
    const active = await findConnection("公式のPoints");
    await user.click(active.getByRole("button", { name: "解除" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText(/別のMarketsのアカウントに連携することはできません/)).toBeTruthy();
    expect(deletions).toHaveLength(0);
    await user.click(dialog.getByRole("button", { name: "解除" }));

    const notice = await screen.findByText("Points連携を解除しました。");
    await waitFor(() => expect(notice.closest('[role="status"]')).toBe(document.activeElement));
    expect(await screen.findByText("再認可が必要")).toBeTruthy();
    // 前の連携の結果は、残さない。
    expect(screen.queryByText("Pointsと連携しました。")).toBeNull();
    expect(deletions.map(({ params }) => params.id)).toEqual(["connection-a"]);
  });

  it("進行中の取引で使っていれば、該当するオークションを示す", async () => {
    mockConnections([ACTIVE]);
    mockApi("DELETE", "/me/points-connections/:id", () =>
      problemResponse(409, "POINTS_UNLINK_BLOCKED", { auctionIds: ["auction-a"] }),
    );
    mockApi("QUERY", "/auctions/:id", () =>
      dataResponse({ auctionId: "auction-a", title: "ロゴの相談", status: "OPEN" }),
    );
    const { user } = await renderApp("/settings/points-connection");
    const active = await findConnection("公式のPoints");
    await user.click(active.getByRole("button", { name: "解除" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "解除" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Points連携を解除できません。",
    );
    const link = await screen.findByRole("link", { name: "ロゴの相談" });
    expect(link.getAttribute("href")).toBe("/auctions/auction-a");
  });

  it("連携から戻ったら、見ていた画面へ戻るリンクを示す", async () => {
    mockConnections([ACTIVE]);
    saveReturnPath("/auctions/auction-a");
    await renderApp("/settings/points-connection?linkResult=LINKED");
    expect(await screen.findByText("Pointsと連携しました。")).toBeTruthy();
    expect(screen.getByRole("link", { name: "見ていた画面に戻る" }).getAttribute("href")).toBe(
      "/auctions/auction-a",
    );
  });

  it("別の本人のPoints名義では、過去に連携していた場合も含めて案内する", async () => {
    mockConnections([]);
    const { router } = await renderApp(
      "/settings/points-connection?error=account_already_linked_to_different_user",
    );
    expect((await screen.findByRole("alert")).textContent).toContain("過去に連携していました");
    // 再読み込みで繰り返さないように、URLから消し、案内は残す。
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(screen.getByRole("alert").textContent).toContain("過去に連携していました");
  });
});
