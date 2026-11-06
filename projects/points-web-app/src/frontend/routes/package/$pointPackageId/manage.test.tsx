import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { bodyOf, mockApi, problemResponse } from "../../../test/support/api-responses";
import { mockSignedIn, server } from "../../../test/support/msw-server";
import { pointPackageFactory } from "../../../test/support/public-factories";
import { renderRoute } from "../../../test/support/render-route";

/**
 * ログイン中の管理者と、管理画面のパッケージの取得・更新を置き換える。
 * パッケージは、公開の評価軸と匿名表示の評価軸を構成に持つ。
 * 送った本文を順に記録した配列を返す。
 */
function mockManagedPackage() {
  mockSignedIn({ id: "user_1", name: "山田" });
  return mockApi("/point-packages/package_1", (_body, request) =>
    request.method === "PATCH"
      ? HttpResponse.json(bodyOf({ id: "package_1", version: 2 }))
      : HttpResponse.json(
          bodyOf(
            pointPackageFactory.build({
              id: "package_1",
              editable: true,
              admins: [
                {
                  hidden: false,
                  userId: "user_1",
                  name: "山田",
                  addedAt: "2026-01-01T00:00:00.000Z",
                },
              ],
              totalWeight: 3,
              components: [
                {
                  type: "AXIS",
                  evaluationCriterionId: "criterion_1",
                  name: "開発",
                  status: "ACTIVE",
                  weight: 1,
                  displayOrder: 0,
                  anonymized: false,
                },
                {
                  type: "AXIS",
                  evaluationCriterionId: "criterion_2",
                  name: "匿名Aの評価軸",
                  weight: 2,
                  displayOrder: 1,
                  anonymized: true,
                },
              ],
            }),
          ),
        ),
  );
}

/**
 * パッケージの管理画面の、構成の編集・完全削除・管理者を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 * @see ./manage.tsx
 */
describe("パッケージの管理画面", () => {
  it("全構成を一度に取得し、匿名表示の要素は表示言語の匿名名で示す", async () => {
    const requests = mockManagedPackage();
    renderRoute("/package/package_1/manage", { language: "en" });

    expect(
      await screen.findByRole("heading", { level: 1, name: "Manage 公開パッケージ" }),
    ).toBeTruthy();
    expect(screen.getByText("Anonymous criterion A")).toBeTruthy();
    expect(
      within(screen.getByRole("tablist"))
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Settings", "Administrators", "Announcements"]);
    expect(requests[0]).toEqual({ pageSize: 1000 });
  });

  it("構成と状態を変えると、変更前後の構成と停止の影響を確認してから、全構成で更新する", async () => {
    const user = userEvent.setup();
    const requests = mockManagedPackage();
    renderRoute("/package/package_1/manage");

    const weight = await screen.findByLabelText("1件目の割合");
    await user.clear(weight);
    await user.type(weight, "4");
    await user.click(screen.getByRole("radio", { name: "停止中" }));
    await user.click(screen.getByRole("button", { name: "確認する" }));

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    expect(within(confirmation).getByText("変更前の構成")).toBeTruthy();
    expect(within(confirmation).getAllByText("2/3・約66.6667%")).toHaveLength(2);
    expect(
      within(confirmation).getByText(/このパッケージを通る構成を新しい自動分配から外します。/),
    ).toBeTruthy();
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    expect(await screen.findByText("設定を保存しました。")).toBeTruthy();
    expect(requests.filter((body) => "expectedVersion" in body)).toEqual([
      {
        expectedVersion: 1,
        status: "INACTIVE",
        components: [
          { type: "AXIS", evaluationCriterionId: "criterion_1", weight: 4 },
          { type: "AXIS", evaluationCriterionId: "criterion_2", weight: 2 },
        ],
      },
    ]);
  });

  it("保存した後は、サーバーが正規化した今の構成でフォームを作り直す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    let weight = 1;
    mockApi("/point-packages/package_1", (_body, request) => {
      if (request.method === "PATCH") weight = 2;
      return request.method === "PATCH"
        ? HttpResponse.json(bodyOf({ id: "package_1", version: 2 }))
        : HttpResponse.json(
            bodyOf(
              pointPackageFactory.build({
                id: "package_1",
                editable: true,
                version: weight,
                components: [
                  {
                    type: "AXIS",
                    evaluationCriterionId: "criterion_1",
                    name: "開発",
                    status: "ACTIVE",
                    weight: 1,
                    displayOrder: 0,
                    anonymized: false,
                  },
                  {
                    type: "AXIS",
                    evaluationCriterionId: "criterion_2",
                    name: "翻訳",
                    status: "ACTIVE",
                    weight,
                    displayOrder: 1,
                    anonymized: false,
                  },
                ],
              }),
            ),
          );
    });
    renderRoute("/package/package_1/manage");

    const input = await screen.findByLabelText("2件目の割合");
    await user.clear(input);
    await user.type(input, "4");
    await user.clear(screen.getByLabelText("1件目の割合"));
    await user.type(screen.getByLabelText("1件目の割合"), "2");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    await user.click(await screen.findByRole("button", { name: "確定する" }));
    await screen.findByText("設定を保存しました。");

    await waitFor(() =>
      expect((screen.getByLabelText("2件目の割合") as HTMLInputElement).value).toBe("2"),
    );
    expect((screen.getByLabelText("1件目の割合") as HTMLInputElement).value).toBe("1");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    expect(await screen.findByText("変更した項目がありません。")).toBeTruthy();
  });

  it("構成の循環の誤りを、何件目の構成要素かで示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/point-packages/package_1", (_body, request) =>
      request.method === "PATCH"
        ? problemResponse(422, {
            code: "VALIDATION_FAILED",
            errors: [
              {
                field: "components.1.pointPackageId",
                code: "POINT_PACKAGE_CYCLE_DETECTED",
                message: "Cycle.",
              },
            ],
          })
        : HttpResponse.json(
            bodyOf(
              pointPackageFactory.build({
                id: "package_1",
                editable: true,
                components: [
                  {
                    type: "AXIS",
                    evaluationCriterionId: "criterion_1",
                    name: "開発",
                    status: "ACTIVE",
                    weight: 1,
                    displayOrder: 0,
                    anonymized: false,
                  },
                ],
              }),
            ),
          ),
    );
    renderRoute("/package/package_1/manage");

    await user.click(await screen.findByRole("button", { name: "構成要素を追加" }));
    await user.click(
      within(screen.getByRole("radiogroup", { name: "2件目の種類" })).getByRole("radio", {
        name: "パッケージ",
      }),
    );
    await user.type(screen.getByLabelText("2件目のID"), "package_1");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    expect((await within(confirmation).findByRole("alert")).textContent).toContain(
      "2件目のID: パッケージの構成が循環しています。",
    );
  });

  it("使われているパッケージの削除の失敗では、利用の停止を案内する", async () => {
    const user = userEvent.setup();
    mockManagedPackage();
    server.use(
      http.delete("/api/v1/point-packages/package_1", () =>
        problemResponse(409, { code: "POINT_PACKAGE_IN_USE" }),
      ),
    );
    renderRoute("/package/package_1/manage");

    await user.click(await screen.findByRole("button", { name: "完全に削除" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "完全に削除" }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("このパッケージは使われているため、削除できません。");
    expect(alert.textContent).toContain("削除の代わりに、利用を停止してください。");
  });

  it("管理者のタブでは、パッケージの管理者を追加する", async () => {
    const user = userEvent.setup();
    mockManagedPackage();
    const adds = mockApi("/point-packages/package_1/admins", () =>
      HttpResponse.json(
        bodyOf({
          hidden: false,
          userId: "user_1",
          name: "山田",
          addedAt: "2026-01-01T00:00:00.000Z",
        }),
      ),
    );
    renderRoute("/package/package_1/manage?tab=admins");

    await user.type(await screen.findByLabelText("追加する利用者のユーザーID"), "user_1");
    await user.click(screen.getByRole("button", { name: "管理者に追加" }));

    expect(await screen.findByText("山田さんはすでに管理者です。")).toBeTruthy();
    await waitFor(() => expect(adds).toEqual([{ userId: "user_1" }]));
  });
});
