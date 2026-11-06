import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { server } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";

/**
 * 認証のエラー画面の、エラーの値ごとの案内とやり直しを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 * @see ./error.tsx
 */
describe("認証のエラー画面", () => {
  it.each([
    ["access_denied", "認証元でログインが中止されました"],
    ["state_not_found", "ログインの手続きが途中で切れました"],
    ["payload_expired", "ログインの手続きが途中で切れました"],
    ["unable_to_get_user_info", "認証元との通信に失敗しました"],
    ["something_else", "認証に失敗しました"],
    ["constructor", "認証に失敗しました"],
  ])("%sでは、案内とエラーコードを表示する", async (error, guidance) => {
    renderRoute(`/auth/error?error=${error}`);

    const main = await screen.findByRole("main");
    expect(main.textContent).toContain(guidance);
    expect(main.textContent).toContain(`エラーコード：${error}`);
  });

  it("英語では、英語で案内する", async () => {
    renderRoute("/auth/error?error=access_denied", { language: "en" });

    expect(await screen.findByText(/Signing in was canceled at the provider/)).toBeTruthy();
  });

  it("やり直すと、ログインのモーダルを開く", async () => {
    const user = userEvent.setup();
    renderRoute("/auth/error?error=state_not_found");

    await user.click(await screen.findByRole("button", { name: "もう一度ログインする" }));

    expect(await screen.findByRole("dialog", { name: "ログイン" })).toBeTruthy();
  });

  it("外部アプリの設定による認可の失敗では、認可の失敗として案内し、Pointsへのログインのやり直しを案内しない", async () => {
    renderRoute("/auth/error?error=client_disabled");

    expect(
      await screen.findByRole("heading", { level: 1, name: "認可できませんでした" }),
    ).toBeTruthy();
    expect(screen.getByText(/連携先のアプリの設定に問題がある/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "もう一度ログインする" })).toBeNull();
  });

  it("ログイン停止中では、停止中であることを案内し、ログインのやり直しを案内しない", async () => {
    renderRoute("/auth/error?error=BANNED_USER");

    expect(await screen.findByText(/ログインが停止されています/)).toBeTruthy();
    expect(screen.getByText("エラーコード：BANNED_USER")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "もう一度ログインする" })).toBeNull();
  });

  it("この画面のヘッダーからログインしても、成功後はホームへ戻る", async () => {
    const user = userEvent.setup();
    const callbackURLs: unknown[] = [];
    server.use(
      http.post("/api/auth/sign-in/social", async ({ request }) => {
        callbackURLs.push(((await request.json()) as { callbackURL: string }).callbackURL);
        return HttpResponse.json({ url: "https://github.com/login/oauth", redirect: false });
      }),
    );
    renderRoute("/auth/error?error=access_denied");

    await user.click(await screen.findByRole("button", { name: "ログイン" }));
    await user.click(await screen.findByRole("button", { name: "GitHubで続ける" }));

    await expect.poll(() => callbackURLs).toEqual(["/"]);
  });
});
