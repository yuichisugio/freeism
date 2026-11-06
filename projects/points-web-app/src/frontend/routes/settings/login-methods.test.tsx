import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { problemResponse } from "../../test/support/api-responses";
import { expectFocusOn } from "../../test/support/focus";
import { mockSignedIn, server } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";

/**
 * Better Authの標準の`listAccounts`の1行を作る。
 */
function accountRow(id: string, providerId: string, createdAt = "2026-01-02T03:04:05.000Z") {
  return {
    id,
    providerId,
    accountId: `${providerId}-subject`,
    userId: "user_1",
    scopes: [],
    createdAt,
    updatedAt: createdAt,
  };
}

/**
 * ログイン中の本人と、ログイン手段とAccounts連携の行の一覧を置き換える。
 */
function signInWithAccounts() {
  mockSignedIn({ id: "user_1", name: "山田" });
  server.use(
    http.get("/api/auth/list-accounts", () =>
      HttpResponse.json([
        accountRow("account_google", "google"),
        accountRow("account_github", "github", "2026-02-03T04:05:06.000Z"),
        accountRow("account_accounts", "accounts-connection_1"),
      ]),
    ),
  );
}

/**
 * ログイン手段の追加の開始の要求を記録する。
 * 認証元の画面へは移らないよう、`redirect: false`で応答する。
 */
function captureLinkSocial() {
  const bodies: unknown[] = [];
  server.use(
    http.post("/api/auth/link-social", async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json({ url: "https://github.com/login/oauth", redirect: false });
    }),
  );
  return bodies;
}

/**
 * ログイン手段の画面の、一覧・追加の開始・認証元から戻った後の表示を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 * @see ./login-methods.tsx
 */
describe("ログイン手段", () => {
  it("Google・GitHubの行だけを追加日時とともに表示し、解除の操作は出さない", async () => {
    signInWithAccounts();
    renderRoute("/settings/login-methods");

    const list = await screen.findByRole("list", { name: "追加済みのログイン手段" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Google"),
      expect.stringContaining("GitHub"),
    ]);
    expect(rows[1]!.textContent).toContain("2026/02/03 04:05 UTC");
    expect(screen.getByText("追加したログイン手段は解除できません。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /解除/ })).toBeNull();
  });

  it("追加は、この画面へ戻る絶対URLを付けて連携を始める", async () => {
    const user = userEvent.setup();
    signInWithAccounts();
    const bodies = captureLinkSocial();
    renderRoute("/settings/login-methods");

    await user.click(await screen.findByRole("button", { name: "GitHubを追加" }));

    await expect
      .poll(() => bodies)
      .toEqual([
        expect.objectContaining({
          provider: "github",
          callbackURL: `${window.location.origin}/settings/login-methods?linkResult=LINKED`,
          errorCallbackURL: `${window.location.origin}/settings/login-methods`,
        }),
      ]);
  });

  it("追加を始められなければ、失敗を示してボタンを押せる状態に戻す", async () => {
    const user = userEvent.setup();
    signInWithAccounts();
    server.use(
      http.post("/api/auth/link-social", () =>
        problemResponse(429, { code: "RATE_LIMITED" }, { "Retry-After": "30" }),
      ),
    );
    renderRoute("/settings/login-methods");

    await user.click(await screen.findByRole("button", { name: "Googleを追加" }));

    expect((await screen.findByRole("alert")).textContent).toContain("回数");
    expect(screen.getByRole("button", { name: "Googleを追加" }).hasAttribute("disabled")).toBe(
      false,
    );
  });

  it("追加の後に戻ると、追加したことを案内へフォーカスを移して示す", async () => {
    signInWithAccounts();
    renderRoute("/settings/login-methods?linkResult=LINKED");

    const notice = await screen.findByText("ログイン手段を追加しました。");
    expectFocusOn(notice);
  });

  it("別の本人に連携済みのアカウントで戻ると、その理由とエラーコードを示す", async () => {
    signInWithAccounts();
    renderRoute("/settings/login-methods?error=account_already_linked_to_different_user");

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("ログイン手段を追加できませんでした");
    expect(alert.textContent).toContain(
      "このアカウントは、別のPointsのユーザーに連携されています。",
    );
    expect(alert.textContent).toContain("エラーコード：account_already_linked_to_different_user");
  });

  it("一覧を取得できなければ、失敗と再読み込みの操作を示す", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    server.use(
      http.get("/api/auth/list-accounts", () =>
        problemResponse(429, { code: "RATE_LIMITED" }, { "Retry-After": "30" }),
      ),
    );
    renderRoute("/settings/login-methods");

    expect((await screen.findByRole("alert")).textContent).toContain("回数");
    expect(screen.getByRole("button", { name: "再読み込み" })).toBeTruthy();
  });
});
