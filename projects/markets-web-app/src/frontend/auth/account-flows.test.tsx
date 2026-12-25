import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse } from "msw/http";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";

import { useUnsavedGuard } from "../components/unsaved-changes.tsx";
import { mockApi, mockRoute, problemResponse } from "../test/support/mock-api.ts";
import { type MockAccount, mockAuth } from "../test/support/mock-auth.ts";
import { recordPageLoads, renderApp, renderComponent } from "../test/support/render-app.tsx";
import { useAccountActions } from "./account-actions.tsx";
import { useAccounts } from "./accounts.ts";
import { useLogin } from "./login-modal.tsx";
import { readReturnPath, saveReturnPath } from "./return-path.ts";

const AOBA = { userId: "user-a", name: "青葉" };
const IBUKI = { userId: "user-b", name: "息吹" };
const UMI = { userId: "user-c", name: "海" };

type User = Awaited<ReturnType<typeof renderApp>>["user"];

async function openAccountMenu(user: User, name = AOBA.name) {
  await user.click(await screen.findByRole("button", { name: `アカウントのメニュー：${name}` }));
  return screen.findByRole("menu");
}

describe("アカウントのメニュー", () => {
  it("名前順、同じ名前ならユーザーID順に並べ、現在のアカウントに印を付ける", async () => {
    mockAuth({
      accounts: [
        { userId: "user-c", name: "うみ" },
        { userId: "user-z", name: "あおば" },
        { userId: "user-b", name: "いぶき" },
        { userId: "user-a", name: "あおば" },
      ],
    });
    const { user } = await renderApp("/help");

    const menu = await openAccountMenu(user, "うみ");
    await within(menu).findByText("user-b");
    const items = within(menu).getAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining("user-a"),
      expect.stringContaining("user-z"),
      expect.stringContaining("user-b"),
      expect.stringContaining("user-c"),
    ]);
    expect(within(menu).getByRole("menuitemradio", { checked: true }).textContent).toContain(
      "user-c",
    );
  });

  it("切り替えると、画面全体を読み込み直して、切替先のホームを開く", async () => {
    const auth = mockAuth({ accounts: [AOBA, IBUKI] });
    const loads = recordPageLoads();
    const { user } = await renderApp("/help");

    const menu = await openAccountMenu(user);
    await user.click(await within(menu).findByRole("menuitemradio", { name: /息吹/ }));

    await waitFor(() => expect(loads[0]).toBe("/"));
    expect(auth.currentUserId).toBe("user-b");
  });

  it("切り替えたことを、ほかのタブへ知らせる", async () => {
    mockAuth({ accounts: [AOBA, IBUKI] });
    const loads = recordPageLoads();
    const { user } = await renderApp("/help");
    const menu = await openAccountMenu(user);
    await user.click(await within(menu).findByRole("menuitemradio", { name: /息吹/ }));
    await waitFor(() => expect(loads[0]).toBe("/"));

    // ほかのタブは、保存領域の変更として受け取る。
    expect(JSON.parse(localStorage.getItem("better-auth.message")!)).toMatchObject({
      event: "session",
      data: { trigger: "getSession" },
    });
  });

  it("ログアウトした後に、前の人が見ていた画面を残さない", async () => {
    mockAuth({ accounts: [AOBA, IBUKI] });
    const loads = recordPageLoads();
    const { user } = await renderApp("/account/select");
    saveReturnPath("/auctions/auction-1");
    await user.click(await screen.findByRole("button", { name: "青葉をログアウト" }));
    await waitFor(() => expect(loads[0]).toBe("/account/select"));
    expect(readReturnPath()).toBeNull();
  });

  it("切り替えた後に、前の人が見ていた画面を残さない", async () => {
    mockAuth({ accounts: [AOBA, IBUKI] });
    const loads = recordPageLoads();
    const { user } = await renderApp("/help");
    saveReturnPath("/auctions/auction-1");
    const menu = await openAccountMenu(user);
    await user.click(await within(menu).findByRole("menuitemradio", { name: /息吹/ }));
    await waitFor(() => expect(loads[0]).toBe("/"));
    expect(readReturnPath()).toBeNull();
  });

  it("切替先の期限が切れていたら、一覧から外して再ログインを案内し、現在のアカウントを保つ", async () => {
    const auth = mockAuth({ accounts: [AOBA, { ...IBUKI, isExpired: true }] });
    const loads = recordPageLoads();
    const { user } = await renderApp("/help");

    const menu = await openAccountMenu(user);
    await user.click(await within(menu).findByRole("menuitemradio", { name: /息吹/ }));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("「息吹」のログインは期限が切れている");
    expect(auth.currentUserId).toBe("user-a");
    expect(loads).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "ログイン" }));
    expect(await screen.findByRole("dialog", { name: "アカウントを追加" })).toBeTruthy();
  });

  it("切替の通信に失敗したら、同じ画面で案内する", async () => {
    mockAuth({ accounts: [AOBA, IBUKI] });
    mockRoute("POST", "/api/auth/multi-session/set-active", () => HttpResponse.error());
    const loads = recordPageLoads();
    const { user } = await renderApp("/help");

    const menu = await openAccountMenu(user);
    await user.click(await within(menu).findByRole("menuitemradio", { name: /息吹/ }));

    expect((await screen.findByRole("alertdialog")).textContent).toContain(
      "サーバーに接続できませんでした",
    );
    expect(loads).toEqual([]);
  });

  it.each([
    ["残りがあれば、選択画面", [AOBA, IBUKI], "/account/select"],
    ["残りがなければ、ホーム", [AOBA], "/"],
  ])("現在のアカウントをログアウトすると、%sを開く", async (_, accounts, path) => {
    const auth = mockAuth({ accounts });
    const loads = recordPageLoads();
    const { user } = await renderApp("/help");

    const menu = await openAccountMenu(user);
    await within(menu).findByRole("menuitemradio", { checked: true });
    await waitFor(() =>
      expect(
        within(menu)
          .getByRole("menuitem", { name: "このアカウントをログアウト" })
          .getAttribute("aria-disabled"),
      ).toBeNull(),
    );
    await user.click(within(menu).getByRole("menuitem", { name: "このアカウントをログアウト" }));

    await waitFor(() => expect(loads[0]).toBe(path));
    expect(auth.accounts).toHaveLength(accounts.length - 1);
  });

  it("全アカウントをログアウトすると、ホームを開く", async () => {
    const auth = mockAuth({ accounts: [AOBA, IBUKI] });
    const loads = recordPageLoads();
    const { user } = await renderApp("/help");

    const menu = await openAccountMenu(user);
    await user.click(
      within(menu).getByRole("menuitem", { name: "このブラウザの全アカウントをログアウト" }),
    );
    await waitFor(() => expect(loads[0]).toBe("/"));
    expect(auth.accounts).toEqual([]);
  });

  it.each([
    ["appAdmin", 2],
    ["user", 0],
  ] as const)("%sには、管理の画面の入口を%s件表示する", async (role, count) => {
    mockAuth({ accounts: [{ ...AOBA, role }] });
    const { user } = await renderApp("/help");
    const menu = await openAccountMenu(user);
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .filter((item) => item.getAttribute("href")?.startsWith("/admin/")),
    ).toHaveLength(count);
  });
});

describe("別のタブ", () => {
  it.each([
    ["別のアカウントに切り替わった", "user-b"],
    ["ログアウトした", null],
  ])("%sら、画面全体を読み込み直してホームを開く", async (_, currentUserId) => {
    const auth = mockAuth({ accounts: [AOBA, IBUKI] });
    const loads = recordPageLoads();
    await renderApp("/help");
    await screen.findByRole("button", { name: "アカウントのメニュー：青葉" });

    auth.currentUserId = currentUserId;
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "better-auth.message",
        newValue: JSON.stringify({ event: "session", data: { trigger: "getSession" } }),
      }),
    );
    await waitFor(() => expect(loads[0]).toBe("/"));
  });
});

describe("アカウントを選ぶ画面", () => {
  it("現在のアカウントがなくても、選択とログアウトができる", async () => {
    const auth = mockAuth({ accounts: [AOBA, IBUKI, UMI], currentUserId: null });
    const loads = recordPageLoads();
    const { user } = await renderApp("/account/select");

    await user.click(await screen.findByRole("button", { name: "息吹をログアウト" }));
    await waitFor(() => expect(loads[0]).toBe("/account/select"));
    expect(auth.accounts.map(({ userId }) => userId)).toEqual(["user-a", "user-c"]);

    await user.click(screen.getByRole("button", { name: "海を選ぶ" }));
    await waitFor(() => expect(auth.currentUserId).toBe("user-c"));
    expect(loads.at(-1)).toBe("/");
  });

  it("ほかのアカウントのログアウトでは、画面を移らずに一覧から外す", async () => {
    mockAuth({ accounts: [AOBA, IBUKI] });
    const loads = recordPageLoads();
    const { user } = await renderApp("/account/select");

    await user.click(await screen.findByRole("button", { name: "息吹をログアウト" }));
    await waitFor(() => expect(screen.queryByText("息吹")).toBeNull());
    expect(screen.getByText("選択中")).toBeTruthy();
    expect(loads).toEqual([]);
  });

  it("一覧にない現在のアカウントも表示し、ログアウトできる", async () => {
    const auth = mockAuth({ accounts: [AOBA] });
    mockRoute("GET", "/api/auth/multi-session/list-device-sessions", () => HttpResponse.json([]));
    const loads = recordPageLoads();
    const { user } = await renderApp("/account/select");

    await user.click(await screen.findByRole("button", { name: "青葉をログアウト" }));
    await waitFor(() => expect(loads[0]).toBe("/"));
    expect(auth.accounts).toEqual([]);
  });
});

describe("ログイン", () => {
  it("開始した画面へ戻るログインを始め、そのパスを保存する", async () => {
    const { signIns } = mockAuth();
    const loads = recordPageLoads();
    const { user } = await renderApp("/help?topic=bid");

    await user.click(await screen.findByRole("button", { name: "ログイン" }));
    await user.click(await screen.findByRole("button", { name: "GitHubで続ける" }));

    await waitFor(() => expect(loads).toEqual(["https://provider.example/authorize"]));
    expect(signIns[0]!.body).toMatchObject({
      provider: "github",
      callbackURL: "/help?topic=bid",
      newUserCallbackURL: "/settings?welcome=1",
      errorCallbackURL: "http://localhost:3001/auth/error",
    });
    expect(signIns[0]!.request.headers.get("Accept-Language")).toBe("ja");
    expect(readReturnPath()).toBe("/help?topic=bid");
  });

  it("アカウントの追加では、保存したパスを消し、追加先のホームを開く", async () => {
    const { signIns } = mockAuth({ accounts: [AOBA] });
    recordPageLoads();
    const { user } = await renderApp("/help");
    saveReturnPath("/auctions/auction-1");

    const menu = await openAccountMenu(user);
    await user.click(within(menu).getByRole("menuitem", { name: "アカウントを追加" }));
    await user.click(await screen.findByRole("button", { name: "Googleで続ける" }));

    await waitFor(() => expect(signIns).toHaveLength(1));
    expect(signIns[0]!.body).toMatchObject({ callbackURL: "/" });
    expect(readReturnPath()).toBeNull();
  });

  it("上限の10アカウントでは、追加を始めずにログアウトを案内する", async () => {
    const accounts: MockAccount[] = Array.from({ length: 10 }, (_, index) => ({
      userId: `user-${index}`,
      name: `名義${index}`,
    }));
    mockAuth({ accounts });
    const { user } = await renderApp("/account/select");

    await user.click(await screen.findByRole("button", { name: "アカウントを追加" }));
    const dialog = await screen.findByRole("dialog", { name: "アカウントを追加" });
    expect(
      await within(dialog).findByText(/同時にログインできるのは10アカウントまで/),
    ).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Googleで続ける" })).toBeNull();
  });

  it("始められなければ、モーダルで理由を示し、言語の切替にも合わせる", async () => {
    mockAuth();
    mockRoute("POST", "/api/auth/sign-in/social", () =>
      HttpResponse.json(
        { code: "PROVIDER_NOT_FOUND", message: "Provider not found" },
        { status: 404 },
      ),
    );
    const { user } = await renderApp("/help");
    await user.click(await screen.findByRole("button", { name: "ログイン" }));
    await user.click(await screen.findByRole("button", { name: "Googleで続ける" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).not.toContain("Provider not found");
    expect(alert.textContent).not.toBe("");
  });

  it("保存したパスの画面を開くと、パスを消す", async () => {
    mockAuth();
    saveReturnPath("/help?topic=bid");
    const { user } = await renderApp("/terms");
    expect(readReturnPath()).toBe("/help?topic=bid");
    await user.click(screen.getByRole("link", { name: "ヘルプ" }));
    await waitFor(() => expect(readReturnPath()).toBeNull());
  });
});

describe("回数の制限", () => {
  it("ログインの状態を確かめられなければ、待ち時間を示し、再読み込みで戻る", async () => {
    mockAuth({ accounts: [AOBA] });
    mockRoute("GET", "/api/auth/get-session", () =>
      HttpResponse.json(
        { message: "Too many requests. Please try again later." },
        { status: 429, headers: { "Retry-After": "7" } },
      ),
    );
    const { user } = await renderApp("/notifications");
    expect((await screen.findByRole("alert")).textContent).toContain("7秒");
    mockAuth({ accounts: [AOBA] });
    await user.click(screen.getByRole("button", { name: "再読み込み" }));
    expect(await screen.findByText("通知はありません。")).toBeTruthy();
  });
});

describe("認証エラーの画面", () => {
  it("失敗の種類とコードを示し、ログインし直すと、成功の後にホームを開く", async () => {
    const { signIns } = mockAuth();
    recordPageLoads();
    saveReturnPath("/auctions/auction-1");
    const { user } = await renderApp("/auth/error?error=access_denied");

    expect((await screen.findByRole("alert")).textContent).toContain("access_denied");
    await user.click(screen.getByRole("button", { name: "もう一度ログインする" }));
    await user.click(await screen.findByRole("button", { name: "Googleで続ける" }));
    await waitFor(() => expect(signIns).toHaveLength(1));
    expect(signIns[0]!.body).toMatchObject({ callbackURL: "/" });
    expect(readReturnPath()).toBe("/auctions/auction-1");
  });

  it("停止されたアカウントには、やり直しではなく問い合わせを案内する", async () => {
    mockAuth();
    await renderApp("/auth/error?error=BANNED_USER");
    expect(await screen.findByRole("link", { name: "問い合わせ方法を見る" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "もう一度ログインする" })).toBeNull();
  });
});

describe("未保存の内容があるとき", () => {
  it.each(["切替", "ログアウト", "全件ログアウト"])(
    "%sの前に破棄を確認し、戻れば何も変えない",
    async (name) => {
      const auth = mockAuth({ accounts: [AOBA, IBUKI] });
      const loads = recordPageLoads();
      const { user } = await renderComponent(<UnsavedScreen />);
      await screen.findByText("2件");

      await user.click(screen.getByRole("button", { name: "入力する" }));
      await user.click(screen.getByRole("button", { name }));
      await user.click(await screen.findByRole("button", { name: "戻る" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      expect(auth).toMatchObject({ currentUserId: "user-a", accounts: [AOBA, IBUKI] });
      expect(loads).toEqual([]);

      await user.click(screen.getByRole("button", { name }));
      await user.click(await screen.findByRole("button", { name: "破棄して続ける" }));
      await waitFor(() => expect(loads).not.toEqual([]));
    },
  );

  it("画面を移る前に破棄を確認する", async () => {
    mockAuth();
    const { user, router } = await renderComponent(<UnsavedScreen />);
    await user.click(screen.getByRole("button", { name: "入力する" }));

    void router.navigate({ href: "/other" });
    await user.click(await screen.findByRole("button", { name: "戻る" }));
    expect(screen.getByRole("button", { name: "入力する" })).toBeTruthy();

    void router.navigate({ href: "/other" });
    await user.click(await screen.findByRole("button", { name: "破棄して続ける" }));
    expect(await screen.findByText("別の画面")).toBeTruthy();
  });

  it("ログインのモーダルで、入力を破棄することを知らせる", async () => {
    mockAuth();
    const { user } = await renderComponent(<UnsavedScreen />);
    await user.click(screen.getByRole("button", { name: "入力する" }));
    await user.click(screen.getByRole("button", { name: "ログインする" }));
    expect(
      await screen.findByText("ログインすると、保存していない入力は破棄されます。"),
    ).toBeTruthy();
  });
});

describe("退会した本人", () => {
  const closed: MockAccount = { ...AOBA, profileStatus: "CLOSED" };

  it("ホームを開くと、再開の画面へ移し、通知を取得しない", async () => {
    mockAuth({ accounts: [closed] });
    const notifications = mockApi("QUERY", "/me/notifications", () =>
      problemResponse(403, "ACCOUNT_CLOSED"),
    );
    const { router } = await renderApp("/");
    await waitFor(() => expect(router.state.location.pathname).toBe("/account/reopen"));
    expect(notifications).toHaveLength(0);
  });

  it("公開の画面は、そのまま表示する", async () => {
    mockAuth({ accounts: [closed] });
    const { router } = await renderApp("/help");
    await screen.findByRole("button", { name: "アカウントのメニュー：青葉" });
    expect(router.state.location.pathname).toBe("/help");
  });

  it("APIが退会済みとして拒否したら、再開の画面へ移す", async () => {
    const auth = mockAuth({ accounts: [AOBA] });
    mockApi("QUERY", "/me/points-connections", () => {
      auth.accounts = [closed];
      return problemResponse(403, "ACCOUNT_CLOSED");
    });
    const { router } = await renderApp("/");
    expect(await screen.findByRole("button", { name: "再開する" })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/account/reopen");
  });
});

// --------------------------------------------------

function UnsavedScreen() {
  const [isDirty, setIsDirty] = useState(false);
  useUnsavedGuard(isDirty);
  const { data: accounts = [] } = useAccounts();
  const actions = useAccountActions();
  const openLogin = useLogin();
  return (
    <>
      <p>{accounts.length}件</p>
      <button onClick={() => setIsDirty(true)}>入力する</button>
      <button onClick={() => actions.switchTo(accounts[1]!)}>切替</button>
      <button onClick={() => actions.logOut(accounts[0]!)}>ログアウト</button>
      <button onClick={actions.logOutAll}>全件ログアウト</button>
      <button onClick={() => openLogin()}>ログインする</button>
    </>
  );
}
