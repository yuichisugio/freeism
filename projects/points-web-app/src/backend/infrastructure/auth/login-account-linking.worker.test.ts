import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

import {
  findLoginOwnerId,
  githubLogin,
  googleLogin,
  linkLoginAccount,
  signInWith,
} from "../../test/support/oauth-login";
import { APP_ORIGIN, createTestBrowser } from "../../test/support/test-browser";

/**
 * ログイン手段の明示連携と、ログイン手段の解除の拒否を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
describe("ログイン手段の明示連携", () => {
  it("ログイン中の本人がGitHubを連携すると、同じユーザーIDへ追加し、GitHubでも同じ本人でログインできる", async () => {
    const browser = createTestBrowser();
    const google = googleLogin();
    const github = githubLogin();
    await signInWith(browser, google);
    const userId = await findLoginOwnerId(google);

    const response = await linkLoginAccount(browser, github);

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/");
    expect(await findLoginOwnerId(github)).toBe(userId);
    const otherBrowser = createTestBrowser();
    await signInWith(otherBrowser, github);
    const session = await otherBrowser.fetch("/api/auth/get-session");
    expect(await session.json()).toMatchObject({ user: { id: userId } });
  });

  it("別の本人に連携済みのGitHubは、連携を拒否して既存の対応を保つ", async () => {
    const owner = createTestBrowser();
    const github = githubLogin();
    const ownerGoogle = googleLogin();
    await signInWith(owner, ownerGoogle);
    await linkLoginAccount(owner, github);
    const other = createTestBrowser();
    const otherGoogle = googleLogin();
    await signInWith(other, otherGoogle);

    const response = await linkLoginAccount(other, github);

    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location") ?? "", APP_ORIGIN);
    expect(location.searchParams.get("error")).toBe("account_already_linked_to_different_user");
    expect(await findLoginOwnerId(github)).toBe(await findLoginOwnerId(ownerGoogle));
    const otherAccounts = await env.DB.prepare("SELECT provider_id FROM account WHERE user_id = ?")
      .bind(await findLoginOwnerId(otherGoogle))
      .all();
    expect(otherAccounts.results).toEqual([{ provider_id: "google" }]);
  });
});

describe("ログイン手段の解除", () => {
  it("Googleのログイン手段は、標準の解除を拒否して行を残す", async () => {
    const browser = createTestBrowser();
    const google = googleLogin();
    await signInWith(browser, google);
    await linkLoginAccount(browser, githubLogin());
    const userId = await findLoginOwnerId(google);
    const googleAccountId = await env.DB.prepare(
      "SELECT id FROM account WHERE provider_id = 'google' AND user_id = ?",
    )
      .bind(userId)
      .first<string>("id");

    const response = await browser.postJson("/api/auth/unlink-account", {
      accountId: googleAccountId,
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "LOGIN_ACCOUNT_DELETION_FORBIDDEN" });
    expect(await findLoginOwnerId(google)).toBe(userId);
  });
});
