import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

import { findLoginOwnerId, googleLogin, signInWith } from "../../test/support/oauth-login";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";

/**
 * セッションの有効期間（7日）と更新間隔（1日）。
 */
const SESSION_EXPIRES_IN_SECONDS = 604_800;
const SESSION_UPDATE_AGE_SECONDS = 86_400;

/**
 * 利用時にセッションを7日へ延長し、延長した期限をブラウザのCookieにも返すことを確かめる。
 * 業務APIや、退会済みの本人を確かめる前処理が先に呼ばれても、延長をCookieへ返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
describe("セッションの延長", () => {
  it.each([
    ["Points独自API", (browser: TestBrowser) => browser.fetch("/api/v1/me/settings")],
    [
      "退会済みの本人を確かめるBetter Authの経路",
      (browser: TestBrowser) => browser.fetch("/api/auth/list-accounts"),
    ],
  ])("更新間隔を過ぎたセッションは、%sの後も延長した期限をCookieへ返す", async (_, request) => {
    const browser = createTestBrowser();
    const login = googleLogin();
    await signInWith(browser, login);
    await makeSessionDueForRefresh(await findLoginOwnerId(login));

    const responses = [await request(browser), await browser.fetch("/api/auth/get-session")];

    const renewedCookies = responses
      .flatMap((response) => response.headers.getSetCookie())
      .filter(
        (cookie) =>
          cookie.startsWith("points.session_token=") &&
          cookie.includes(`Max-Age=${SESSION_EXPIRES_IN_SECONDS}`),
      );
    expect(renewedCookies).toHaveLength(1);
  });
});

// --------------------------------------------------

/**
 * 本人のセッションを、最後の更新から更新間隔を少し過ぎた状態にする。
 */
async function makeSessionDueForRefresh(userId: string): Promise<void> {
  const expiresAt =
    Date.now() + (SESSION_EXPIRES_IN_SECONDS - SESSION_UPDATE_AGE_SECONDS) * 1000 - 60_000;
  await env.DB.prepare("UPDATE session SET expires_at = ? WHERE user_id = ?")
    .bind(expiresAt, userId)
    .run();
}
