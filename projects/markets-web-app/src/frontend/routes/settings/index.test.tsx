import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import type { UserProfile } from "../../../shared/contracts/users.ts";
import { readReturnPath, saveReturnPath } from "../../auth/return-path.ts";
import { setLanguage } from "../../i18n/language.ts";
import { dataResponse, mockApi, problemResponse } from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { recordPageLoads, renderApp } from "../../test/support/render-app.tsx";

const PROFILE: UserProfile = {
  userId: "user-a",
  name: "青葉",
  averageRating: null,
  reviewCount: 0,
  blackCount: 0,
  verifiedAccounts: [],
  externalAccounts: [{ service: "GitHub", accountName: "aoba" }],
};

/** 本人のプロフィールのAPI。保存した内容は、セッションの表示名にも反映する。 */
function mockProfile(role?: "appAdmin") {
  const account = { userId: "user-a", name: PROFILE.name, role };
  const auth = mockAuth({ accounts: [account] });
  let profile = PROFILE;
  mockApi("QUERY", "/users/:id", () => dataResponse(profile));
  const updates = mockApi("PATCH", "/users/:id", ({ body }) => {
    profile = { ...profile, ...(body as Partial<UserProfile>) };
    auth.accounts = [{ ...account, name: profile.name }];
    return dataResponse(profile);
  });
  return { auth, updates };
}

const findNameField = () => screen.findByRole<HTMLInputElement>("textbox", { name: "表示名" });

describe("プロフィールの設定", () => {
  it("表示名と外部サービスのアカウント名を保存し、完了の案内へフォーカスを移す", async () => {
    const { updates } = mockProfile();
    const { user } = await renderApp("/settings");
    const name = await findNameField();
    expect(name.value).toBe("青葉");
    expect(screen.getByRole("link", { name: "公開プロフィールを見る" }).getAttribute("href")).toBe(
      "/users/user-a",
    );

    await user.clear(name);
    await user.type(name, "青葉ソフト");
    await user.click(screen.getByRole("button", { name: "追加" }));
    const second = within(screen.getByRole("group", { name: "2件目" }));
    await user.type(second.getByRole("textbox", { name: "サービス名" }), "X");
    await user.type(second.getByRole("textbox", { name: "アカウント名" }), "aoba_soft");
    const first = within(screen.getByRole("group", { name: "1件目" }));
    await user.click(first.getByRole("button", { name: "この行を外す" }));
    await user.click(screen.getByRole("button", { name: "保存" }));

    const notice = await screen.findByText("保存しました。");
    await waitFor(() => expect(notice.closest('[role="status"]')).toBe(document.activeElement));
    expect(updates.map(({ params, body }) => [params.id, body])).toEqual([
      [
        "user-a",
        { name: "青葉ソフト", externalAccounts: [{ service: "X", accountName: "aoba_soft" }] },
      ],
    ]);
    // 共通ヘッダーの表示名も、保存した内容に変える。
    expect(
      await screen.findByRole("button", { name: "アカウントのメニュー：青葉ソフト" }),
    ).toBeTruthy();
  });

  it("保存の後に編集を始めたら、完了の案内を消す。元の内容に戻しても、続けて入力できる", async () => {
    mockProfile();
    const { user } = await renderApp("/settings");
    const name = await findNameField();
    await user.type(name, "2");
    await user.click(screen.getByRole("button", { name: "保存" }));
    const notice = await screen.findByText("保存しました。");
    await waitFor(() => expect(notice.closest('[role="status"]')).toBe(document.activeElement));

    await user.type(name, "3");
    expect(screen.queryByText("保存しました。")).toBeNull();
    await user.keyboard("{Backspace}45");
    expect(name.value).toBe("青葉245");
    expect(screen.queryByText("保存しました。")).toBeNull();

    await user.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("保存しました。");
    await user.click(screen.getByRole("button", { name: "この行を外す" }));
    expect(screen.queryByText("保存しました。")).toBeNull();
  });

  it("空の表示名と、大文字と小文字だけが違うサービス名の重複を、送る前に示す", async () => {
    const { updates } = mockProfile();
    const { user } = await renderApp("/settings");
    await user.clear(await findNameField());
    await user.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findByText("入力してください。")).toBeTruthy();

    await user.type(await findNameField(), "青葉");
    await user.click(screen.getByRole("button", { name: "追加" }));
    const second = within(screen.getByRole("group", { name: "2件目" }));
    await user.type(second.getByRole("textbox", { name: "サービス名" }), "github");
    await user.type(second.getByRole("textbox", { name: "アカウント名" }), "other");
    await user.click(screen.getByRole("button", { name: "保存" }));
    expect(await second.findByText("同じ値が重なっています。")).toBeTruthy();
    expect(updates).toHaveLength(0);
  });

  it("保存していない変更があれば、設定のほかの画面へ移る前に破棄を確認する", async () => {
    mockProfile();
    mockApi("QUERY", "/me/points-connections", () => dataResponse([]));
    mockApi("QUERY", "/points-providers", () => dataResponse([]));
    const { user, router } = await renderApp("/settings");
    await user.type(await findNameField(), "2");
    setLanguage("en");
    const menu = within(await screen.findByRole("navigation", { name: "Settings" }));
    expect(menu.getByRole("link", { current: "page" }).textContent).toBe("Profile");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Display name" }).value).toBe(
      "青葉2",
    );

    await user.click(menu.getByRole("link", { name: "Points connections" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Discard and continue" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/points-connection"));
  });

  it("保存の失敗では、APIが示した項目を画面の名前で示す", async () => {
    mockProfile();
    mockApi("PATCH", "/users/:id", () =>
      problemResponse(422, "VALIDATION_FAILED", {
        errors: [{ field: "externalAccounts.0.accountName", code: "INVALID_FORMAT", message: "" }],
      }),
    );
    const { user } = await renderApp("/settings");
    await user.type(await findNameField(), "2");
    await user.click(screen.getByRole("button", { name: "保存" }));
    expect((await screen.findByRole("alert")).textContent).toContain("外部サービスのアカウント名");
  });

  it("初回登録の後は、設定の前でも使えることと、見ていた画面へ戻るリンクを示す", async () => {
    const { auth } = mockProfile();
    auth.accounts = [{ userId: "user-a", name: "仮ユーザー" }];
    saveReturnPath("/auctions/auction-a");
    const { user, router } = await renderApp("/settings?welcome=1");
    expect(await screen.findByText("登録が完了しました")).toBeTruthy();
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(screen.getByText("表示名は「仮ユーザー」です。")).toBeTruthy();
    expect(screen.getByText("設定を終える前も、そのまま利用できます。")).toBeTruthy();
    expect(screen.getByRole("link", { name: "見ていた画面に戻る" }).getAttribute("href")).toBe(
      "/auctions/auction-a",
    );
    await user.type(await findNameField(), "2");
    expect(screen.getByText("登録が完了しました")).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("退会", () => {
  async function openClosure(role?: "appAdmin") {
    const { auth } = mockProfile(role);
    const app = await renderApp("/settings");
    await app.user.click(await screen.findByRole("button", { name: "退会する" }));
    const dialog = within(await screen.findByRole("alertdialog", { name: "退会しますか？" }));
    return { ...app, auth, dialog };
  }

  it("削除する情報と残る記録を確認する。管理者の権限は、管理者だけに示す", async () => {
    const { dialog } = await openClosure("appAdmin");
    expect(dialog.getByRole("heading", { name: "削除する情報" })).toBeTruthy();
    expect(dialog.getByRole("heading", { name: "残る記録" })).toBeTruthy();
    expect(dialog.getByText("管理者の権限")).toBeTruthy();
  });

  it.each([
    { rest: "ほかのログインが残っていれば、アカウントの選択", others: 1, url: "/account/select" },
    { rest: "ログインが残っていなければ、ホーム", others: 0, url: "/" },
  ])("退会したら、$rest の画面を読み込み直して開く", async ({ others, url }) => {
    const loads = recordPageLoads();
    const { user, auth, dialog } = await openClosure();
    expect(dialog.queryByText("管理者の権限")).toBeNull();
    if (others > 0) auth.accounts.push({ userId: "user-b", name: "別名義" });
    mockApi("POST", "/me/closure", () => {
      auth.accounts = auth.accounts.filter(({ userId }) => userId !== "user-a");
      auth.currentUserId = null;
      return dataResponse({ userId: "user-a", profileStatus: "CLOSED" });
    });
    saveReturnPath("/auctions/auction-a");
    await user.click(dialog.getByRole("button", { name: "退会する" }));
    await waitFor(() => expect(loads).toEqual([url]));
    // 次にログインした人へ、前の人が見ていた画面を示さない。
    expect(readReturnPath()).toBeNull();
  });

  it("進行中の取引があれば、該当するオークションを示す", async () => {
    const { user, dialog } = await openClosure();
    mockApi("POST", "/me/closure", () =>
      problemResponse(409, "ACCOUNT_CLOSE_BLOCKED", { auctionIds: ["auction-a"] }),
    );
    mockApi("QUERY", "/auctions/:id", () =>
      dataResponse({ auctionId: "auction-a", title: "ロゴの相談", status: "SCHEDULED" }),
    );
    await user.click(dialog.getByRole("button", { name: "退会する" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "進行中の取引があるため、退会できません。",
    );
    expect(screen.getByText("開始前の出品は、取り消すと退会できます。")).toBeTruthy();
    const link = await screen.findByRole("link", { name: "ロゴの相談" });
    expect(link.getAttribute("href")).toBe("/auctions/auction-a");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
