import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import type { OAuthClient } from "../../../shared/contracts/oauth-clients";
import { bodyOf, mockApi } from "../../test/support/api-responses";
import { mockSignedIn } from "../../test/support/msw-server";
import { searchResultFactory } from "../../test/support/public-factories";
import { renderRoute } from "../../test/support/render-route";

/**
 * 管理している一時停止中のOAuthクライアント。
 */
const oauthClient: OAuthClient = {
  clientId: "client_1",
  name: "Markets",
  uri: null,
  description: null,
  redirectUris: ["https://markets.example.com/callback"],
  jwks: { keys: [] },
  status: "INACTIVE",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  admins: [],
};

/**
 * 管理対象の一覧の、評価軸・パッケージの取得と、管理画面・作成画面への導線を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除のapi
 * @see ./managed.tsx
 */
describe("管理対象の一覧", () => {
  beforeEach(() => {
    mockApi("/oauth-clients", () => HttpResponse.json(bodyOf([])));
  });

  it("本人が管理できる評価軸とパッケージを種類ごとに取得し、管理画面と作成画面への導線を表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    const searches = mockApi("/search", (body) =>
      HttpResponse.json(
        bodyOf(
          (body.types as string[])[0] === "EVALUATION_CRITERION"
            ? [
                searchResultFactory.build({
                  id: "criterion_1",
                  name: "開発",
                  isPublic: false,
                  editable: true,
                }),
              ]
            : [
                searchResultFactory.build({
                  type: "POINT_PACKAGE",
                  id: "package_1",
                  name: "公開パッケージ",
                  status: "INACTIVE",
                  editable: true,
                }),
              ],
          { hasNext: (body.types as string[])[0] === "POINT_PACKAGE" },
        ),
      ),
    );
    renderRoute("/settings/managed");

    const criteria = await screen.findByRole("region", { name: "評価軸" });
    const criterionItem = (await within(criteria).findByText("開発")).closest("li")!;
    expect(within(criterionItem).getByText("非公開")).toBeTruthy();
    expect(within(criterionItem).getByRole("link", { name: "開発" }).getAttribute("href")).toBe(
      "/criteria/criterion_1/manage",
    );
    expect(within(criterionItem).queryByRole("link", { name: "公開プロフィール" })).toBeNull();
    const packages = screen.getByRole("region", { name: "パッケージ" });
    const packageItem = (await within(packages).findByText("公開パッケージ")).closest("li")!;
    expect(within(packageItem).getByText("停止中")).toBeTruthy();
    expect(
      within(packageItem).getByRole("link", { name: "公開プロフィール" }).getAttribute("href"),
    ).toBe("/package/package_1");
    expect(
      within(packageItem).getByRole("link", { name: "公開パッケージ" }).getAttribute("href"),
    ).toBe("/package/package_1/manage");
    expect(screen.getByRole("link", { name: "評価軸を作成" }).getAttribute("href")).toBe(
      "/criteria/new",
    );
    expect(screen.getByRole("link", { name: "パッケージを作成" }).getAttribute("href")).toBe(
      "/package/new",
    );
    expect(within(packages).getByRole("navigation", { name: "ページの移動" })).toBeTruthy();
    expect(searches).toEqual(
      expect.arrayContaining([
        {
          types: ["EVALUATION_CRITERION"],
          permissionFilter: "EDITABLE",
          sort: "CREATED_AT_DESC",
          page: 1,
          pageSize: 20,
        },
        {
          types: ["POINT_PACKAGE"],
          permissionFilter: "EDITABLE",
          sort: "CREATED_AT_DESC",
          page: 1,
          pageSize: 20,
        },
      ]),
    );
  });

  it("ページを移ると、その種類だけ次のページを取得する", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const searches = mockApi("/search", (body) =>
      HttpResponse.json(
        bodyOf([searchResultFactory.build()], { page: body.page, hasNext: body.page === 1 }),
      ),
    );
    renderRoute("/settings/managed");

    const criteria = await screen.findByRole("region", { name: "評価軸" });
    await user.click(await within(criteria).findByRole("button", { name: "次のページ" }));

    await waitFor(() =>
      expect(searches).toContainEqual(
        expect.objectContaining({ types: ["EVALUATION_CRITERION"], page: 2 }),
      ),
    );
    expect(searches.filter((body) => body.page === 2)).toHaveLength(1);
  });

  it("管理対象がなければ、種類ごとに0件の案内を表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/search", () => HttpResponse.json(bodyOf([])));
    renderRoute("/settings/managed");

    expect(await screen.findByText("管理している評価軸はありません。")).toBeTruthy();
    expect(await screen.findByText("管理しているパッケージはありません。")).toBeTruthy();
  });

  it("削除して移ってきたら、削除の完了を案内する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/search", () => HttpResponse.json(bodyOf([])));
    renderRoute("/settings/managed?deleted=EVALUATION_CRITERION");

    expect(await screen.findByText("評価軸を削除しました。")).toBeTruthy();
  });

  it("管理しているOAuthクライアントを表示し、開発者向けの画面への導線を置く", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/search", () => HttpResponse.json(bodyOf([])));
    const requests = mockApi("/oauth-clients", () => HttpResponse.json(bodyOf([oauthClient])));
    renderRoute("/settings/managed");

    const clients = await screen.findByRole("region", { name: "OAuthクライアント" });
    const item = (await within(clients).findByText("Markets")).closest("li")!;
    expect(within(item).getByText("client_1")).toBeTruthy();
    expect(within(item).getByText("一時停止中")).toBeTruthy();
    expect(within(item).getByRole("link", { name: "Markets" }).getAttribute("href")).toBe(
      "/settings/developer",
    );
    expect(requests).toEqual([{}]);
    expect(screen.queryByRole("region", { name: "アプリ全体" })).toBeNull();
  });

  it("OAuthクライアントの2ページ目からは、開発者向けの画面の同じページへ移る", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/search", () => HttpResponse.json(bodyOf([])));
    const requests = mockApi("/oauth-clients", () =>
      HttpResponse.json(bodyOf([oauthClient], { page: 2, hasPrevious: true })),
    );
    renderRoute("/settings/managed?clientsPage=2");

    const clients = await screen.findByRole("region", { name: "OAuthクライアント" });
    expect(
      (await within(clients).findByRole("link", { name: "Markets" })).getAttribute("href"),
    ).toBe("/settings/developer?page=2");
    expect(requests).toEqual([{ page: 2 }]);
  });

  it("全体管理者には、全体のお知らせと接続先Accountsの管理への導線を置く", async () => {
    mockSignedIn({ id: "user_1", name: "山田", role: "appAdmin" });
    mockApi("/search", () => HttpResponse.json(bodyOf([])));
    renderRoute("/settings/managed");

    const appAdmin = await screen.findByRole("region", { name: "アプリ全体" });
    expect(
      ["全体のお知らせ", "接続先Accounts"].map((name) =>
        within(appAdmin).getByRole("link", { name }).getAttribute("href"),
      ),
    ).toEqual(["/admin/announcements", "/admin/accounts-connections"]);
  });
});
