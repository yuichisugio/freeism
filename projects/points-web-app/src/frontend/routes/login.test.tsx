import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { openBrowserLocation } from "../test/support/browser-location";
import { spyDocumentReload } from "../test/support/document-reload";
import { mockSignedIn, server } from "../test/support/msw-server";
import { renderRoute } from "../test/support/render-route";

/**
 * OAuth Providerがログイン画面へ付ける、署名付きのクエリ。
 * 同じ名前の`ba_param`を並べ、署名する項目の名前を示す。
 */
const SIGNED_QUERY = new URLSearchParams([
  ["response_type", "code"],
  ["client_id", "client_1"],
  ["redirect_uri", "https://client.example.com/callback"],
  ["scope", "openid points:edit"],
  ["state", "state_1"],
  ["exp", "1700000600"],
  ["ba_iat", "1700000000000"],
  ["ba_param", "ba_iat"],
  ["ba_param", "client_id"],
  ["ba_param", "exp"],
  ["ba_param", "redirect_uri"],
  ["ba_param", "response_type"],
  ["ba_param", "scope"],
  ["ba_param", "state"],
  ["sig", "signature_1"],
]).toString();

/**
 * 画面のURLを、テストのたびに既定へ戻す。
 */
afterEach(() => {
  openBrowserLocation("/");
});

/**
 * 指定したクエリのログイン画面を、ブラウザの画面のURLにもして描画する。
 */
function renderLoginPage(query = SIGNED_QUERY, options?: Parameters<typeof renderRoute>[1]) {
  openBrowserLocation(`/login?${query}`);
  return renderRoute(`/login?${query}`, options);
}

/**
 * ヘッダーのアカウントのメニューを開き、メニューを返す。
 */
async function openAccountMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "アカウントのメニュー: 山田" }));
  return screen.findByRole("menu");
}

/**
 * 標準のBetter Authの要求の本文を記録する。
 * 画面を移さないよう、`redirect: false`で応答する。
 */
function captureAuthRequests(path: string) {
  const bodies: unknown[] = [];
  server.use(
    http.post(path, async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json({ url: "/oauth/consent?sig=next", redirect: false });
    }),
  );
  return bodies;
}

/**
 * 外部アプリの認可の途中で表示するログイン画面を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#同意と連携の開始
 * @see ./login.tsx
 */
describe("OAuthのログイン画面", () => {
  it("未ログインでは、連携を続けるためのログインを案内し、ログインの開始に署名付きのクエリを付けて送る", async () => {
    const user = userEvent.setup();
    const bodies = captureAuthRequests("/api/auth/sign-in/social");
    renderLoginPage();

    expect(
      await screen.findByRole("heading", { level: 1, name: "ログインして連携を続ける" }),
    ).toBeTruthy();
    expect(screen.getByText(/利用規約とプライバシーポリシーに同意したことになります/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Googleで続ける" }));

    await expect.poll(() => bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      provider: "google",
      callbackURL: `/login?${SIGNED_QUERY}`,
      errorCallbackURL: `${window.location.origin}/login?${SIGNED_QUERY}`,
      oauth_query: SIGNED_QUERY,
    });
  });

  it("ログインを始められなければ、連携先のアプリからのやり直しを案内する", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/auth/sign-in/social", () =>
        HttpResponse.json({ error: "invalid_signature" }, { status: 400 }),
      ),
    );
    renderLoginPage();

    await user.click(await screen.findByRole("button", { name: "Googleで続ける" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "ログインを始められませんでした。時間が経った場合は、連携先のアプリから最初からやり直してください。",
    );
  });

  it("認証元で中止して戻ると、中止を案内し、失敗の値を除いた画面のURLでログインをやり直せる", async () => {
    const user = userEvent.setup();
    const bodies = captureAuthRequests("/api/auth/sign-in/social");
    renderLoginPage(`${SIGNED_QUERY}&error=access_denied`);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("認証元でログインが中止されました");
    expect(alert.textContent).toContain("エラーコード：access_denied");
    await user.click(screen.getByRole("button", { name: "Googleで続ける" }));

    await expect.poll(() => bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      callbackURL: `/login?${SIGNED_QUERY}`,
      errorCallbackURL: `${window.location.origin}/login?${SIGNED_QUERY}`,
      oauth_query: SIGNED_QUERY,
    });
  });

  it("ログイン済みでは、標準の再開で認可へ戻る", async () => {
    const bodies = captureAuthRequests("/api/auth/oauth2/continue");
    mockSignedIn({ id: "user_1", name: "山田" });
    renderLoginPage();

    expect(await screen.findByText("連携を続けています。")).toBeTruthy();
    await expect.poll(() => bodies).toEqual([{ selected: true, oauth_query: SIGNED_QUERY }]);
  });

  it("退会済みの本人は、再開の失敗から再開の画面へ移る", async () => {
    server.use(
      http.post("/api/auth/oauth2/continue", () =>
        HttpResponse.json(
          { code: "ACCOUNT_CLOSED", message: "Account is closed" },
          { status: 403 },
        ),
      ),
      http.all("/api/v1/me/reopening/preview", () =>
        HttpResponse.json({ data: { points: [] }, meta: { requestId: "req_1" } }),
      ),
    );
    mockSignedIn({ id: "user_1", name: "山田" });
    const { router } = renderLoginPage();

    await expect.poll(() => router.state.location.pathname).toBe("/account/reopen");
  });

  it("アカウントの選択を求める要求では、ログイン中のアカウントから選び、切り替えてから標準の再開で認可へ戻る", async () => {
    const user = userEvent.setup();
    const documentReload = spyDocumentReload();
    const requests: { path: string; body: unknown }[] = [];
    const current = { id: "user_1", name: "山田" };
    const selected = { id: "user_2", name: "佐藤" };
    server.use(
      http.post("/api/auth/multi-session/set-active", async ({ request }) => {
        requests.push({ path: "set-active", body: await request.json() });
        // 切替の後は、サーバーの使用中のセッションが選んだ本人になる。
        mockSignedIn(selected, [current, selected]);
        return HttpResponse.json({ session: {}, user: {} });
      }),
      http.post("/api/auth/oauth2/continue", async ({ request }) => {
        requests.push({ path: "continue", body: await request.json() });
        return HttpResponse.json({ url: "/oauth/consent?sig=next", redirect: false });
      }),
    );
    mockSignedIn(current, [current, selected]);
    renderLoginPage(`${SIGNED_QUERY}&prompt=select_account`);

    expect(
      await screen.findByRole("heading", { level: 1, name: "連携するアカウントを選ぶ" }),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "別のアカウントでログイン" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Googleで続ける" })).toBeTruthy();
    const row = (await screen.findByText("佐藤")).closest("li")!;
    await user.click(within(row).getByRole("button", { name: "このアカウントで続ける" }));

    await expect
      .poll(() => requests)
      .toEqual([
        { path: "set-active", body: { sessionToken: "token-user_2" } },
        { path: "continue", body: { selected: true, oauth_query: SIGNED_QUERY } },
      ]);
    expect(await screen.findByText("連携を続けています。")).toBeTruthy();
    // 切替によるセッションの取り直しは非同期のため、本人の変更によるホームの読み込み直しが起きうる間を待つ。
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(documentReload).not.toHaveBeenCalled();
  });

  it("現在のアカウントを選んでも、選んだアカウントを有効にしてから標準の再開で認可へ戻る", async () => {
    const user = userEvent.setup();
    const requests: { path: string; body: unknown }[] = [];
    server.use(
      http.post("/api/auth/multi-session/set-active", async ({ request }) => {
        requests.push({ path: "set-active", body: await request.json() });
        return HttpResponse.json({ session: {}, user: {} });
      }),
      http.post("/api/auth/oauth2/continue", async ({ request }) => {
        requests.push({ path: "continue", body: await request.json() });
        return HttpResponse.json({ url: "/oauth/consent?sig=next", redirect: false });
      }),
    );
    const current = { id: "user_1", name: "山田" };
    mockSignedIn(current, [current, { id: "user_2", name: "佐藤" }]);
    renderLoginPage(`${SIGNED_QUERY}&prompt=select_account`);

    const row = (await screen.findByText("山田", { selector: "li *" })).closest("li")!;
    await user.click(within(row).getByRole("button", { name: "このアカウントで続ける" }));

    await expect
      .poll(() => requests)
      .toEqual([
        { path: "set-active", body: { sessionToken: "token-user_1" } },
        { path: "continue", body: { selected: true, oauth_query: SIGNED_QUERY } },
      ]);
  });

  it("切替先のログインが期限切れなら、再ログインを案内し、一覧を取り直して再開しない", async () => {
    const user = userEvent.setup();
    const bodies = captureAuthRequests("/api/auth/oauth2/continue");
    const current = { id: "user_1", name: "山田" };
    server.use(
      http.post("/api/auth/multi-session/set-active", () => {
        // 期限切れのセッションは、サーバーが一覧から外す。
        mockSignedIn(current, [current]);
        return HttpResponse.json({ code: "UNAUTHORIZED" }, { status: 401 });
      }),
    );
    mockSignedIn(current, [current, { id: "user_2", name: "佐藤" }]);
    renderLoginPage(`${SIGNED_QUERY}&prompt=select_account`);

    const row = (await screen.findByText("佐藤")).closest("li")!;
    await user.click(within(row).getByRole("button", { name: "このアカウントで続ける" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "このアカウントのログインは期限切れか無効になったため、一覧から外しました。",
    );
    await expect.poll(() => screen.queryByText("佐藤")).toBeNull();
    expect(bodies).toEqual([]);
  });

  it("ヘッダーの切替・ログアウト・アカウントの追加には、画面の署名付きのクエリを付けない", async () => {
    const user = userEvent.setup();
    spyDocumentReload();
    const requests: Record<string, unknown> = {};
    for (const [path, body] of [
      ["/api/auth/multi-session/set-active", { session: {}, user: {} }],
      ["/api/auth/multi-session/revoke", { status: true }],
      ["/api/auth/sign-in/social", { url: "/", redirect: false }],
    ] as const) {
      server.use(
        http.post(path, async ({ request }) => {
          requests[path] = await request.json();
          return HttpResponse.json(body);
        }),
      );
    }
    const current = { id: "user_1", name: "山田" };
    mockSignedIn(current, [current, { id: "user_2", name: "佐藤" }]);
    renderLoginPage(`${SIGNED_QUERY}&prompt=login`);

    await user.click(
      within(await openAccountMenu(user)).getByRole("menuitemradio", { name: /佐藤/ }),
    );
    await user.click(
      within(await openAccountMenu(user)).getByRole("menuitem", {
        name: "このアカウントをログアウト",
      }),
    );
    await user.click(
      within(await openAccountMenu(user)).getByRole("menuitem", { name: "アカウントを追加" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "アカウントを追加" });
    await user.click(within(dialog).getByRole("button", { name: "Googleで続ける" }));

    await expect.poll(() => Object.keys(requests)).toHaveLength(3);
    expect(requests).toEqual({
      "/api/auth/multi-session/set-active": { sessionToken: "token-user_2" },
      "/api/auth/multi-session/revoke": { sessionToken: "token-user_1" },
      "/api/auth/sign-in/social": expect.not.objectContaining({ oauth_query: expect.anything() }),
    });
  });

  it("アプリがもう一度のログインを求めたときは、ログイン済みでもログインを案内し、再開しない", async () => {
    const bodies = captureAuthRequests("/api/auth/oauth2/continue");
    mockSignedIn({ id: "user_1", name: "山田" });
    renderLoginPage(`${SIGNED_QUERY}&prompt=login`);

    expect(
      await screen.findByText("連携先のアプリが、もう一度のログインを求めています。"),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "GitHubで続ける" })).toBeTruthy();
    expect(bodies).toEqual([]);
  });

  it("登録を求める要求では、ログイン済みの本人に決まったことを、標準の再開で伝える", async () => {
    const bodies = captureAuthRequests("/api/auth/oauth2/continue");
    mockSignedIn({ id: "user_1", name: "山田" });
    renderLoginPage(`${SIGNED_QUERY}&prompt=create`);

    // 標準のクライアントは、署名した項目だけを付ける。
    await expect.poll(() => bodies).toEqual([{ created: true, oauth_query: SIGNED_QUERY }]);
  });

  it("ログインからの経過時間を求める要求では、ログイン済みでもログインを案内し、再開しない", async () => {
    const bodies = captureAuthRequests("/api/auth/oauth2/continue");
    mockSignedIn({ id: "user_1", name: "山田" });
    renderLoginPage(`${SIGNED_QUERY}&max_age=0`);

    expect(await screen.findByRole("button", { name: "Googleで続ける" })).toBeTruthy();
    expect(bodies).toEqual([]);
  });

  it("再開できなければ、連携先のアプリからのやり直しを案内する", async () => {
    server.use(
      http.post("/api/auth/oauth2/continue", () =>
        HttpResponse.json({ error: "invalid_signature" }, { status: 400 }),
      ),
    );
    mockSignedIn({ id: "user_1", name: "山田" });
    renderLoginPage();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "連携先のアプリから最初からやり直してください",
    );
  });

  it("英語では、英語で案内する", async () => {
    renderLoginPage(SIGNED_QUERY, { language: "en" });

    expect(
      await screen.findByRole("heading", { level: 1, name: "Sign in to continue connecting" }),
    ).toBeTruthy();
  });

  it("画面のURLの署名付きのクエリを、書き換えずに保つ", async () => {
    const { router } = renderLoginPage();

    await screen.findByRole("heading", { level: 1 });

    expect(router.state.location.searchStr).toBe(`?${SIGNED_QUERY}`);
  });
});
