import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import {
  findLoginOwnerId,
  googleLogin,
  signInAsClosedUser,
  signInWith,
} from "../../test/support/oauth-login";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertUser } from "../../test/support/user-rows";
import { organization } from "../db/schema/auth";
import { getAuth } from "./auth";

/**
 * 退会済み（`CLOSED`）の本人が使える認証の経路を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会ボタン
 */
describe("退会済みの本人の認証", () => {
  it("セッションの取得・アカウントの一覧・ログアウトはできる", async () => {
    const { browser, userId } = await signInAsClosedUser();

    const session = await browser.fetch("/api/auth/get-session");
    const deviceSessions = await browser.fetch("/api/auth/multi-session/list-device-sessions");
    const signOut = await browser.postJson("/api/auth/sign-out", {});

    expect(session.status).toBe(200);
    expect(await session.json()).toMatchObject({ user: { id: userId } });
    expect(deviceSessions.status).toBe(200);
    expect(signOut.status).toBe(200);
    expect(await (await browser.fetch("/api/auth/get-session")).json()).toBeNull();
  });

  it("ログイン中のまま、別のアカウントを追加できる", async () => {
    const { browser } = await signInAsClosedUser();
    const added = googleLogin();

    const response = await signInWith(browser, added);

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/");
    const session = await browser.fetch("/api/auth/get-session");
    expect(await session.json()).toMatchObject({ user: { id: await findLoginOwnerId(added) } });
  });

  it.each([
    [
      "ログイン手段の連携",
      (browser: TestBrowser) =>
        browser.postJson("/api/auth/link-social", { provider: "google", callbackURL: "/" }),
    ],
    [
      "連携の解除",
      (browser: TestBrowser) =>
        browser.postJson("/api/auth/unlink-account", { accountId: "unknown-account" }),
    ],
    ["ログイン手段の一覧", (browser: TestBrowser) => browser.fetch("/api/auth/list-accounts")],
  ])("%sは 403 ACCOUNT_CLOSED で拒否する", async (_, request) => {
    const { browser } = await signInAsClosedUser();

    const response = await request(browser);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
  });
});

/**
 * HTTPの要求を伴わない、サーバーからの`auth.api`の呼び出しが、退会済みの確認で止まらないことを確かめる。
 */
describe("サーバーからのBetter Authの呼び出し", () => {
  it("経路を持たない`addMember`で、管理者を追加できる", async () => {
    const userId = await insertUser();
    const organizationId = nanoid();
    await drizzle(env.DB)
      .insert(organization)
      .values({
        id: organizationId,
        name: "evaluation-criterion",
        slug: `evaluation-criterion-${organizationId}`,
        createdAt: new Date(),
      });

    const member = await getAuth(env).api.addMember({
      body: { userId, organizationId, role: "evaluationCriterionAdmin" },
    });

    expect(member).toMatchObject({ userId, organizationId, role: "evaluationCriterionAdmin" });
  });
});
