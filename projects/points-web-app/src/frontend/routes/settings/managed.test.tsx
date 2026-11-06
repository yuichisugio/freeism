import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { bodyOf, mockApi } from "../../test/support/api-responses";
import { mockSignedIn } from "../../test/support/msw-server";
import { searchResultFactory } from "../../test/support/public-factories";
import { renderRoute } from "../../test/support/render-route";

/**
 * 管理対象の一覧の、評価軸・パッケージの取得と、管理画面・作成画面への導線を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除のapi
 * @see ./managed.tsx
 */
describe("管理対象の一覧", () => {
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

    const criteria = await screen.findByRole("region", { name: "管理している評価軸" });
    const criterionItem = (await within(criteria).findByText("開発")).closest("li")!;
    expect(within(criterionItem).getByText("非公開")).toBeTruthy();
    expect(
      within(criterionItem).getByRole("link", { name: "管理画面を開く" }).getAttribute("href"),
    ).toBe("/criteria/criterion_1/manage");
    expect(within(criterionItem).queryByRole("link", { name: "プロフィール" })).toBeNull();
    const packages = screen.getByRole("region", { name: "管理しているパッケージ" });
    const packageItem = (await within(packages).findByText("公開パッケージ")).closest("li")!;
    expect(within(packageItem).getByText("停止中")).toBeTruthy();
    expect(
      within(packageItem).getByRole("link", { name: "プロフィール" }).getAttribute("href"),
    ).toBe("/package/package_1");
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

    const criteria = await screen.findByRole("region", { name: "管理している評価軸" });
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
});
