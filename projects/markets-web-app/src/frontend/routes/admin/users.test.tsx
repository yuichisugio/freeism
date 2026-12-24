import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse } from "msw/http";
import { describe, expect, it } from "vite-plus/test";

import { mockRoute } from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { renderApp } from "../../test/support/render-app.tsx";

interface MockUser {
  id: string;
  name: string;
  role: "user" | "appAdmin";
  profileStatus: "ACTIVE" | "CLOSED";
  banned: boolean;
  banReason: string | null;
}

const toUser = (id: string, name: string, extra: Partial<MockUser> = {}): MockUser => ({
  id,
  name,
  role: "user",
  profileStatus: "ACTIVE",
  banned: false,
  banReason: null,
  ...extra,
});

/** Adminプラグインの標準APIを、利用者の状態を持つ偽物に置き換える。 */
function mockAdmin(extraUsers: MockUser[] = []) {
  mockAuth({ accounts: [{ userId: "admin-a", name: "運営", role: "appAdmin" }] });
  const users = [
    toUser("admin-a", "運営", { role: "appAdmin" }),
    toUser("admin-b", "伊藤", { role: "appAdmin" }),
    toUser("user-a", "青葉"),
    toUser("user-b", "渡辺", { banned: true, banReason: "No reason" }),
    toUser("user-c", "仮ユーザー", { profileStatus: "CLOSED" }),
    ...extraUsers,
  ];
  const find = (id: unknown) => users.find((user) => user.id === id)!;
  const lists = mockRoute("GET", "/api/auth/admin/list-users", ({ request }) => {
    const query = new URL(request.url).searchParams;
    const matched = users.filter((user) =>
      query.get("filterField") === "role"
        ? user.role === query.get("filterValue")
        : String(user.banned) === query.get("filterValue"),
    );
    const offset = Number(query.get("offset"));
    return HttpResponse.json({
      users: matched.slice(offset, offset + Number(query.get("limit"))),
      total: matched.length,
    });
  });
  mockRoute("GET", "/api/auth/admin/get-user", ({ request }) => {
    const user = find(new URL(request.url).searchParams.get("id"));
    return user
      ? HttpResponse.json(user)
      : HttpResponse.json({ code: "USER_NOT_FOUND", message: "x" }, { status: 404 });
  });
  const roles = mockRoute("POST", "/api/auth/admin/set-role", ({ body }) => {
    const { userId, role } = body as { userId: string; role: MockUser["role"] };
    find(userId).role = role;
    return HttpResponse.json({ user: find(userId) });
  });
  const bans = mockRoute("POST", "/api/auth/admin/ban-user", ({ body }) => {
    const { userId, banReason = "No reason" } = body as { userId: string; banReason?: string };
    Object.assign(find(userId), { banned: true, banReason });
    return HttpResponse.json({ user: find(userId) });
  });
  mockRoute("POST", "/api/auth/admin/unban-user", ({ body }) => {
    const { userId } = body as { userId: string };
    Object.assign(find(userId), { banned: false, banReason: null });
    return HttpResponse.json({ user: find(userId) });
  });
  return { lists, roles, bans };
}

type User = Awaited<ReturnType<typeof renderApp>>["user"];

/** 一覧の行を、利用者IDで探す。 */
async function findRow(userId: string) {
  const list = await screen.findByRole("list", { name: /管理者|停止中の利用者/ });
  return within((await within(list).findByText(userId)).closest("li")!);
}

/** 利用者IDで1人を探し、結果を返す。 */
async function searchUser(user: User, userId: string) {
  const input = await screen.findByRole("textbox", { name: "利用者ID" });
  await user.clear(input);
  await user.type(input, `${userId}{Enter}`);
  return within(await screen.findByRole("region", { name: "利用者の検索結果" }));
}

/** 完了の案内を待ち、フォーカスが移ったことを確かめる。 */
async function expectDone(text: string) {
  await waitFor(() => {
    const notice = document.activeElement;
    expect(notice?.getAttribute("role")).toBe("status");
    expect(notice?.textContent).toBe(text);
  });
}

describe("管理者とログインの停止", () => {
  it("管理者の一覧から、確認して管理者を外す。自分には操作を示さない", async () => {
    const { roles } = mockAdmin();
    const { user } = await renderApp("/admin/users");
    expect((await findRow("admin-a")).queryByRole("button")).toBeNull();
    const row = await findRow("admin-b");
    expect(row.getByText("伊藤")).toBeTruthy();
    await user.click(row.getByRole("button", { name: "管理者から外す" }));

    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText("伊藤")).toBeTruthy();
    expect(dialog.getByText("admin-b")).toBeTruthy();
    expect(roles).toHaveLength(0);
    await user.click(dialog.getByRole("button", { name: "管理者から外す" }));
    await expectDone("「伊藤」を管理者から外しました。");
    await waitFor(() => expect(screen.queryByText("admin-b")).toBeNull());
  });

  it("停止中の利用者を理由と並べ、確認してログインを再開する", async () => {
    mockAdmin([toUser("user-d", "鈴木", { banned: true, banReason: "規約に反する出品" })]);
    const { user, router } = await renderApp("/admin/users");
    await user.click(await screen.findByRole("tab", { name: "停止中の利用者" }));
    expect((await findRow("user-d")).getByText(/規約に反する出品/)).toBeTruthy();
    const row = await findRow("user-b");
    expect(row.getByText(/理由の入力なし/)).toBeTruthy();
    expect(router.state.location.search).toEqual({ tab: "banned" });

    await user.click(row.getByRole("button", { name: "ログインを再開する" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "ログインを再開する" }));
    await expectDone("「渡辺」のログインを再開しました。");
    await waitFor(() => expect(screen.queryByText("user-b")).toBeNull());
  });

  it("登録の新しい順に20件ずつ取得し、次のページへ送る", async () => {
    const { lists } = mockAdmin(
      Array.from({ length: 20 }, (_, index) =>
        toUser(`extra-${index}`, `運営${index}`, { role: "appAdmin" }),
      ),
    );
    const { user } = await renderApp("/admin/users");
    await findRow("extra-17");
    expect(screen.queryByText("extra-18")).toBeNull();
    const query = new URL(lists[0]!.request.url).searchParams;
    expect([query.get("sortBy"), query.get("sortDirection")]).toEqual(["createdAt", "desc"]);
    await user.click(screen.getByRole("button", { name: "次のページ" }));
    expect(await screen.findByText("extra-18")).toBeTruthy();
  });

  it("利用者IDで探した人のログインを、理由を添えて停止する", async () => {
    const { bans } = mockAdmin();
    const { user } = await renderApp("/admin/users");
    const target = await searchUser(user, "user-a");
    expect(await target.findByText("青葉")).toBeTruthy();
    await user.click(target.getByRole("button", { name: "ログインを停止する" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.type(dialog.getByRole("textbox", { name: "停止の理由（任意）" }), "迷惑行為");
    await user.click(dialog.getByRole("button", { name: "ログインを停止する" }));
    await expectDone("「青葉」のログインを停止しました。");
    expect(bans.map(({ body }) => body)).toEqual([{ userId: "user-a", banReason: "迷惑行為" }]);
    await waitFor(() =>
      expect(target.queryByRole("button", { name: "ログインを停止する" })).toBeNull(),
    );
  });

  it("探した人を管理者にする", async () => {
    mockAdmin();
    const { user } = await renderApp("/admin/users");
    const target = await searchUser(user, "user-a");
    await user.click(await target.findByRole("button", { name: "管理者にする" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "管理者にする" }));
    await expectDone("「青葉」を管理者にしました。");
    expect((await findRow("user-a")).getByRole("button", { name: "管理者から外す" })).toBeTruthy();
  });

  it("退会済みの人・自分・いない人では、できない操作を示さない", async () => {
    mockAdmin();
    const { user } = await renderApp("/admin/users");
    const closed = await searchUser(user, "user-c");
    expect(await closed.findByText("退会済み")).toBeTruthy();
    expect(closed.queryByRole("button", { name: "管理者にする" })).toBeNull();
    expect(closed.getByRole("button", { name: "ログインを停止する" })).toBeTruthy();

    const self = await searchUser(user, "admin-a");
    expect(await self.findByText("admin-a")).toBeTruthy();
    expect(self.queryByRole("button")).toBeNull();

    const missing = await searchUser(user, "nobody");
    expect(await missing.findByText("利用者が見つかりません。")).toBeTruthy();
  });

  it("操作の失敗を確認の中に示し、理由を残してやり直せる", async () => {
    mockAdmin();
    let attempts = 0;
    const bans = mockRoute("POST", "/api/auth/admin/ban-user", () =>
      attempts++ === 0
        ? HttpResponse.json(
            { message: "Too many requests." },
            { status: 429, headers: { "Retry-After": "7" } },
          )
        : HttpResponse.json({ user: toUser("user-a", "青葉", { banned: true }) }),
    );
    const { user } = await renderApp("/admin/users");
    const target = await searchUser(user, "user-a");
    await user.click(await target.findByRole("button", { name: "ログインを停止する" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.type(dialog.getByRole("textbox"), "迷惑行為");
    await user.click(dialog.getByRole("button", { name: "ログインを停止する" }));
    expect((await dialog.findByRole("alert")).textContent).toContain("7秒");

    await user.click(dialog.getByRole("button", { name: "ログインを停止する" }));
    await expectDone("「青葉」のログインを停止しました。");
    const ban = { userId: "user-a", banReason: "迷惑行為" };
    expect(bans.map(({ body }) => body)).toEqual([ban, ban]);
  });

  it("失敗した確認をやめて別の操作を選んだら、前の失敗を示さない", async () => {
    mockAdmin();
    mockRoute("POST", "/api/auth/admin/set-role", () =>
      HttpResponse.json({ code: "FORBIDDEN", message: "権限がありません" }, { status: 403 }),
    );
    const { user } = await renderApp("/admin/users");
    await user.click((await findRow("admin-b")).getByRole("button", { name: "管理者から外す" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "管理者から外す" }));
    expect((await dialog.findByRole("alert")).textContent).toContain("権限がありません");
    await user.click(dialog.getByRole("button", { name: "やめる" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    await user.click((await findRow("admin-b")).getByRole("button", { name: "管理者から外す" }));
    await screen.findByRole("alertdialog");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("管理者でなければ、権限がないことを示し、APIを呼ばない", async () => {
    const { lists } = mockAdmin();
    mockAuth({ accounts: [{ userId: "user-a", name: "青葉" }] });
    await renderApp("/admin/users");
    expect(await screen.findByText("この画面を使う権限がありません。")).toBeTruthy();
    expect(lists).toHaveLength(0);
  });
});
