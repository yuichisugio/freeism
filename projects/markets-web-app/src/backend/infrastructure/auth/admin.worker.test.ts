import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import { createSignedInUser, createUser } from "../../test/support/auth.ts";
import { TestBrowser } from "../../test/support/browser.ts";
import { mockGoogle, useMockNetwork } from "../../test/support/login-providers.ts";
import { session, user } from "../db/schema/auth.ts";
import { createAuth } from "./auth.ts";

/**
 * 管理者の権限と、ログインの停止を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理者とログインの停止
 */

const db = drizzle(env.DB);
const auth = createAuth(env);
const network = useMockNetwork();

/** 管理者としてログインし、要求を送る関数を返す。 */
async function openAdmin(role = "appAdmin") {
  const { userId, headers } = await createSignedInUser({ role });
  const browser = new TestBrowser(auth, env.APP_ORIGIN);
  return {
    userId,
    get: (path: string) => browser.fetch(path, { headers }),
    post: (path: string, body: object) => browser.fetch(path, { headers, body }),
  };
}

/** 保存済みの本人を読む。 */
async function findUser(id: string) {
  const [row] = await db.select().from(user).where(eq(user.id, id));
  return row;
}

describe("appAdminの操作", () => {
  it("管理者と停止中の利用者を、絞り込んで一覧できる", async () => {
    const admin = await openAdmin();
    const { id: bannedUserId } = await createUser();
    await admin.post("/admin/ban-user", { userId: bannedUserId });

    const admins = await admin.get("/admin/list-users?filterField=role&filterValue=appAdmin");
    const banned = await admin.get("/admin/list-users?filterField=banned&filterValue=true");

    const listIds = async (response: Response) =>
      (await response.json<{ users: { id: string }[] }>()).users.map(({ id }) => id);
    expect(await listIds(admins)).toContain(admin.userId);
    expect(await listIds(banned)).toEqual([bannedUserId]);
  });

  it("退会済みの人も含めて、1人の表示名を取得できる", async () => {
    const admin = await openAdmin();
    const { id } = await createUser({ name: "仮ユーザー", profileStatus: "CLOSED" });

    const response = await admin.get(`/admin/get-user?id=${id}`);

    expect(await response.json()).toMatchObject({
      id,
      name: "仮ユーザー",
      profileStatus: "CLOSED",
    });
  });

  it("管理者を追加し、解除できる", async () => {
    const admin = await openAdmin();
    const { id: userId } = await createUser();

    await admin.post("/admin/set-role", { userId, role: "appAdmin" });
    expect(await findUser(userId)).toMatchObject({ role: "appAdmin" });

    await admin.post("/admin/set-role", { userId, role: "user" });
    expect(await findUser(userId)).toMatchObject({ role: "user" });
  });

  it("ログインを停止すると、期限を設けずに本人の全セッションを失効させる", async () => {
    const admin = await openAdmin();
    const { userId, headers } = await createSignedInUser();

    await admin.post("/admin/ban-user", { userId, banReason: "規約違反" });

    expect(await findUser(userId)).toMatchObject({
      banned: true,
      banReason: "規約違反",
      banExpires: null,
    });
    expect(await db.select().from(session).where(eq(session.userId, userId))).toEqual([]);
    expect(await auth.api.getSession({ headers })).toBeNull();
  });

  it.each([
    ["利用者の削除", "/admin/remove-user", {}],
    ["なりすまし", "/admin/impersonate-user", {}],
    ["属性の変更", "/admin/update-user", { data: { name: "変更" } }],
    ["パスワードの設定", "/admin/set-user-password", { newPassword: "new-password-0123" }],
    ["セッションの一覧", "/admin/list-user-sessions", {}],
  ])("%sはできない", async (_, path, body) => {
    const admin = await openAdmin();
    const target = await createUser();

    const response = await admin.post(path, { userId: target.id, ...body });

    expect(response.status).toBe(403);
    expect(await findUser(target.id)).toMatchObject({ name: target.name });
  });
});

describe("管理者ではない利用者", () => {
  it("管理者の操作は、どれも拒否される", async () => {
    const member = await openAdmin("user");
    const { id: userId } = await createUser();

    const responses = [
      await member.get("/admin/list-users"),
      await member.get(`/admin/get-user?id=${userId}`),
      await member.post("/admin/set-role", { userId: member.userId, role: "appAdmin" }),
      await member.post("/admin/ban-user", { userId }),
      await member.post("/admin/unban-user", { userId }),
    ];

    expect(responses.map(({ status }) => status)).toEqual([403, 403, 403, 403, 403]);
    expect(await findUser(member.userId)).toMatchObject({ role: "user" });
    expect(await findUser(userId)).toMatchObject({ banned: false });
  });
});

describe("退会済みの管理者", () => {
  it("管理者の操作は、どれもACCOUNT_CLOSEDで拒否される", async () => {
    const admin = await openAdmin();
    const { id: userId } = await createUser();
    await db.update(user).set({ profileStatus: "CLOSED" }).where(eq(user.id, admin.userId));

    const responses = [
      await admin.get("/admin/list-users"),
      await admin.post("/admin/ban-user", { userId }),
    ];

    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
    }
    expect(await findUser(userId)).toMatchObject({ banned: false });
  });
});

describe("停止中の本人のログイン", () => {
  it("認証エラー画面へ戻し、再開の後は同じ本人でログインできる", async () => {
    network.use(
      ...mockGoogle({ accountId: nanoid(), email: "real@example.com", name: "実名 太郎" }),
    );
    const login = {
      provider: "google",
      callbackURL: `${env.APP_ORIGIN}/`,
      errorCallbackURL: `${env.APP_ORIGIN}/auth/error`,
    };
    const browser = new TestBrowser(auth, env.APP_ORIGIN);
    await browser.signIn(login);
    const userId = (await browser.getSession())!.user.id;
    const admin = await openAdmin();

    await admin.post("/admin/ban-user", { userId });
    const response = await browser.signIn(login);
    expect(new URL(response.headers.get("location")!).searchParams.get("error")).toBe(
      "BANNED_USER",
    );
    expect(await browser.getSession()).toBeNull();

    await admin.post("/admin/unban-user", { userId });
    await browser.signIn(login);
    expect(await browser.getSession()).toMatchObject({ user: { id: userId } });
  });
});
