import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  bodyOf,
  mockApi,
  problemResponse,
  spyApiCredentials,
} from "../../../test/support/api-responses";
import { mockSignedIn, server } from "../../../test/support/msw-server";
import { evaluationCriterionFactory } from "../../../test/support/public-factories";
import { renderRoute } from "../../../test/support/render-route";

/**
 * ログイン中の管理者と、管理画面の評価軸の取得・更新を置き換える。
 * 送った本文を順に記録した配列を返す。
 */
function signInAsAdmin(overrides: Parameters<typeof evaluationCriterionFactory.build>[0] = {}) {
  mockSignedIn({ id: "user_1", name: "山田" });
  return mockApi("/evaluation-criteria/criterion_1", (_body, request) =>
    request.method === "PATCH"
      ? HttpResponse.json(bodyOf({ id: "criterion_1", version: 4 }))
      : HttpResponse.json(
          bodyOf(
            evaluationCriterionFactory.build({
              id: "criterion_1",
              name: "開発",
              editable: true,
              isPublic: false,
              admins: [
                {
                  hidden: false,
                  userId: "user_1",
                  name: "山田",
                  addedAt: "2026-01-01T00:00:00.000Z",
                },
                {
                  hidden: false,
                  userId: "user_2",
                  name: "佐藤",
                  addedAt: "2026-02-01T00:00:00.000Z",
                },
              ],
              ...overrides,
            }),
          ),
        ),
  );
}

/**
 * 評価軸の管理画面の、タブ・設定の更新と削除・管理者の追加と解除を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除
 * @see ./manage.tsx
 */
describe("評価軸の管理画面", () => {
  it("本人のセッションで取得し、管理のタブを並べ、選んだタブを示す", async () => {
    const credentials = spyApiCredentials();
    signInAsAdmin();
    renderRoute("/criteria/criterion_1/manage?tab=admins");

    expect(await screen.findByRole("heading", { level: 1, name: "開発の管理" })).toBeTruthy();
    const tabs = screen.getByRole("tablist", { name: "管理のタブ" });
    expect(
      within(tabs)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual([
      "設定",
      "直接評価の登録",
      "評価結果",
      "月別の評価方式",
      "交換倍率",
      "管理者",
      "お知らせ",
    ]);
    expect(within(tabs).getByRole("tab", { selected: true }).textContent).toBe("管理者");
    expect(credentials("/evaluation-criteria/criterion_1")).toEqual(["same-origin"]);
  });

  it("管理のタブは、選んでいるタブを見える位置へ寄せ、矢印キーではフォーカスだけを移し、Enterで選ぶ", async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
    const user = userEvent.setup();
    signInAsAdmin();
    const { router } = renderRoute("/criteria/criterion_1/manage?tab=admins");

    const selected = await screen.findByRole("tab", { name: "管理者", selected: true });
    expect(scrollIntoView.mock.contexts).toContain(selected);
    act(() => selected.focus());
    await user.keyboard("{ArrowLeft}");
    await delay(50);

    expect(router.state.location.search).toEqual({ tab: "admins" });
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "交換倍率" }));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.search).toEqual({ tab: "exchange-rates" }));
  });

  it("管理できない公開の評価軸は、権限がないことを示す", async () => {
    signInAsAdmin({ editable: false, isPublic: true });
    renderRoute("/criteria/criterion_1/manage");

    expect(await screen.findByText("この操作を行う権限がありません。")).toBeTruthy();
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("見つからない評価軸は、見つからない画面にする", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/evaluation-criteria/criterion_1", () =>
      problemResponse(404, { code: "RESOURCE_NOT_FOUND" }),
    );
    renderRoute("/criteria/criterion_1/manage");

    expect(await screen.findByText("ページが見つかりません")).toBeTruthy();
  });
});

describe("評価軸の管理画面の設定", () => {
  it("変えた項目だけを、変更前と後で確認してから、今のversionを付けて更新する", async () => {
    const user = userEvent.setup();
    const requests = signInAsAdmin();
    renderRoute("/criteria/criterion_1/manage");

    const name = await screen.findByLabelText("名前");
    await user.clear(name);
    await user.type(name, "開発2");
    await user.click(screen.getByRole("radio", { name: "公開" }));
    await user.click(screen.getByRole("radio", { name: "停止中" }));
    await user.click(screen.getByRole("button", { name: "確認する" }));

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    expect(within(confirmation).getByText("開発2")).toBeTruthy();
    expect(within(confirmation).queryByText("最小単位")).toBeNull();
    expect(
      within(confirmation).getByText(
        "停止すると、決済での利用が止まり、新しい分配の計算元から除かれます。",
      ),
    ).toBeTruthy();
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    expect(await screen.findByText("設定を保存しました。")).toBeTruthy();
    expect(requests.filter((body) => "expectedVersion" in body)).toEqual([
      { expectedVersion: 3, name: "開発2", status: "INACTIVE", isPublic: true },
    ]);
  });

  it("変えた項目がなければ、確認へ進まずに案内する", async () => {
    const user = userEvent.setup();
    signInAsAdmin();
    renderRoute("/criteria/criterion_1/manage");

    await user.click(await screen.findByRole("button", { name: "確認する" }));

    expect(await screen.findByText("変更した項目がありません。")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "内容の確認" })).toBeNull();
  });

  it("ほかの操作で更新されていたら、確認の中に失敗を示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/evaluation-criteria/criterion_1", (_body, request) =>
      request.method === "PATCH"
        ? problemResponse(409, { code: "VERSION_CONFLICT" })
        : HttpResponse.json(
            bodyOf(evaluationCriterionFactory.build({ id: "criterion_1", editable: true })),
          ),
    );
    renderRoute("/criteria/criterion_1/manage");

    await user.type(await screen.findByLabelText("説明"), "を追記");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    expect((await within(confirmation).findByRole("alert")).textContent).toContain(
      "ほかの操作で内容が更新されました。",
    );
  });

  it("完全に削除すると、今のversionを付けて削除し、管理対象の一覧へ移って完了を示す", async () => {
    const user = userEvent.setup();
    signInAsAdmin();
    const deletes: string[] = [];
    server.use(
      http.delete("/api/v1/evaluation-criteria/criterion_1", ({ request }) => {
        deletes.push(new URL(request.url).search);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    // 移った先の管理対象の一覧は、評価軸・パッケージとOAuthクライアントを取得する。
    mockApi("/search", () => HttpResponse.json(bodyOf([])));
    mockApi("/oauth-clients", () => HttpResponse.json(bodyOf([])));
    const { router } = renderRoute("/criteria/criterion_1/manage");

    await user.click(await screen.findByRole("button", { name: "完全に削除" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "完全に削除" }));

    expect(await screen.findByText("評価軸を削除しました。")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/settings/managed");
    expect(deletes).toEqual(["?expectedVersion=3"]);
  });

  it("使われている評価軸の削除の失敗では、利用の停止を案内する", async () => {
    const user = userEvent.setup();
    signInAsAdmin();
    server.use(
      http.delete("/api/v1/evaluation-criteria/criterion_1", () =>
        problemResponse(409, { code: "EVALUATION_CRITERION_IN_USE" }),
      ),
    );
    renderRoute("/criteria/criterion_1/manage");

    await user.click(await screen.findByRole("button", { name: "完全に削除" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "完全に削除" }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("この評価軸は使われているため、削除できません。");
    expect(alert.textContent).toContain("削除の代わりに、利用を停止してください。");
  });
});

describe("評価軸の管理者", () => {
  it("管理者の一覧と人数を示し、ユーザーIDで追加する", async () => {
    const user = userEvent.setup();
    signInAsAdmin();
    const adds = mockApi("/evaluation-criteria/criterion_1/admins", () =>
      HttpResponse.json(
        bodyOf({
          hidden: false,
          userId: "user_3",
          name: "鈴木",
          addedAt: "2026-11-06T00:00:00.000Z",
        }),
        { status: 201 },
      ),
    );
    renderRoute("/criteria/criterion_1/manage?tab=admins");

    expect(await screen.findByText("2/20人")).toBeTruthy();
    expect(screen.getByText("佐藤")).toBeTruthy();
    await user.type(screen.getByLabelText("追加する利用者のユーザーID"), "user_3");
    await user.click(screen.getByRole("button", { name: "管理者に追加" }));

    expect(await screen.findByText("鈴木さんを管理者に追加しました。")).toBeTruthy();
    expect(adds).toEqual([{ userId: "user_3" }]);
  });

  it("追加できない利用者の失敗を示す", async () => {
    const user = userEvent.setup();
    signInAsAdmin();
    mockApi("/evaluation-criteria/criterion_1/admins", () =>
      problemResponse(409, { code: "ADMIN_TARGET_UNAVAILABLE" }),
    );
    renderRoute("/criteria/criterion_1/manage?tab=admins");

    await user.type(await screen.findByLabelText("追加する利用者のユーザーID"), "user_9");
    await user.click(screen.getByRole("button", { name: "管理者に追加" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "指定した利用者を管理者にできません。",
    );
  });

  it("ほかの管理者を解除する", async () => {
    const user = userEvent.setup();
    signInAsAdmin();
    const removals: string[] = [];
    server.use(
      http.delete("/api/v1/evaluation-criteria/criterion_1/admins/user_2", ({ request }) => {
        removals.push(request.url);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderRoute("/criteria/criterion_1/manage?tab=admins");

    await user.click(await screen.findByRole("button", { name: "佐藤さんを解除" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "佐藤さんを解除",
      }),
    );

    await waitFor(() => expect(removals).toHaveLength(1));
    expect(await screen.findByText("佐藤さんを管理者から解除しました。")).toBeTruthy();
  });

  it("自分が抜けると、管理対象の一覧へ移る", async () => {
    const user = userEvent.setup();
    signInAsAdmin();
    server.use(
      http.delete(
        "/api/v1/evaluation-criteria/criterion_1/admins/user_1",
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    // 移った先の管理対象の一覧は、評価軸・パッケージとOAuthクライアントを取得する。
    mockApi("/search", () => HttpResponse.json(bodyOf([])));
    mockApi("/oauth-clients", () => HttpResponse.json(bodyOf([])));
    const { router } = renderRoute("/criteria/criterion_1/manage?tab=admins");

    await user.click(await screen.findByRole("button", { name: "管理者から抜ける" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "管理者から抜ける",
      }),
    );

    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/managed"));
  });
});
