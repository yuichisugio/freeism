import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { mockSignedIn, server } from "../test/support/msw-server";
import { renderRoute } from "../test/support/render-route";

/**
 * ログインの開始の要求を受け取り、本文と`Accept-Language`を記録する。
 * 認証元の画面へは移らないよう、`redirect: false`で応答する。
 */
function captureSignIn() {
  const requests: { body: unknown; language: string | null }[] = [];
  server.use(
    http.post("/api/auth/sign-in/social", async ({ request }) => {
      requests.push({
        body: await request.json(),
        language: request.headers.get("Accept-Language"),
      });
      return HttpResponse.json({ url: "https://accounts.google.com/o/oauth2", redirect: false });
    }),
  );
  return requests;
}

/**
 * ログインのモーダルの表示と、ログインの開始で送る要求を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 * @see ./login-dialog.tsx
 */
describe("ログインのモーダル", () => {
  it("Google・GitHubのボタンと、規約への同意の案内と、規約・プライバシーポリシーへのリンクと、閉じるボタンを表示する", async () => {
    const user = userEvent.setup();
    renderRoute("/terms");

    await user.click(await screen.findByRole("button", { name: "ログイン" }));

    const dialog = await screen.findByRole("dialog", { name: "ログイン" });
    expect(dialog.textContent).toContain("利用規約とプライバシーポリシーに同意したことになります");
    expect(screen.getByRole("button", { name: "Googleで続ける" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "GitHubで続ける" })).toBeTruthy();
    expect(
      screen
        .getAllByRole("link", { name: /利用規約|プライバシーポリシー/ })
        .map((link) => link.getAttribute("target")),
    ).toContain("_blank");
    expect(within(dialog).getByRole("button", { name: "閉じる" })).toBeTruthy();
  });

  it("ログインを始めると、開始した画面へ戻り、初回登録は設定の画面へ移るよう、表示言語を付けて送る", async () => {
    const user = userEvent.setup();
    const requests = captureSignIn();
    renderRoute("/docs/usage", { language: "en" });

    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    await user.click(await screen.findByRole("button", { name: "Continue with GitHub" }));

    await expect
      .poll(() => requests)
      .toEqual([
        {
          body: {
            provider: "github",
            callbackURL: "/docs/usage",
            newUserCallbackURL: "/settings?welcome=1",
            errorCallbackURL: "http://localhost:3000/auth/error",
          },
          language: "en",
        },
      ]);
  });

  it("アカウントを追加すると、成功後は追加したアカウントのホームへ移るよう送る", async () => {
    const user = userEvent.setup();
    const requests = captureSignIn();
    mockSignedIn({ id: "user_1", name: "山田" });
    renderRoute("/docs/usage");

    await user.click(await screen.findByRole("button", { name: "アカウントのメニュー: 山田" }));
    await user.click(await screen.findByRole("menuitem", { name: "アカウントを追加" }));
    await user.click(await screen.findByRole("button", { name: "Googleで続ける" }));

    await expect
      .poll(() => requests.map(({ body }) => (body as { callbackURL: string }).callbackURL))
      .toEqual(["/"]);
  });

  it("ログインを始められなければ、モーダルに失敗を表示し、閉じて開き直すと失敗の表示を消す", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/auth/sign-in/social", () =>
        HttpResponse.json({ code: "RATE_LIMITED", message: "Too many requests" }, { status: 429 }),
      ),
    );
    renderRoute("/terms");

    await user.click(await screen.findByRole("button", { name: "ログイン" }));
    await user.click(await screen.findByRole("button", { name: "Googleで続ける" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "ログインを始められませんでした",
    );

    const dialog = screen.getByRole("dialog", { name: "ログイン" });
    await user.click(within(dialog).getAllByRole("button", { name: "閉じる" })[0]!);
    await user.click(await screen.findByRole("button", { name: "ログイン" }));

    expect(await screen.findByRole("button", { name: "Googleで続ける" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
