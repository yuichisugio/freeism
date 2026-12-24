import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { dataResponse, mockApi, problemResponse } from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { recordPageLoads, renderApp } from "../../test/support/render-app.tsx";

const ACCOUNTS = [{ userId: "user-a", name: "青葉" }];
const TOKEN = "clm_8fJ29xLmQp7vR4sAzK6TnY";
const CLAIM = {
  claimId: "claim-1",
  auctionId: "auction-1",
  auctionTitle: "木の椅子",
  sellerName: "青葉",
  winnerName: "健",
  debitedAt: "2026-01-02T00:00:00.000Z",
  quantity: 2,
  isSeller: true,
};

/** ログインの間に預けたトークンを含む、`sessionStorage`のすべての値。 */
const readStorage = () => JSON.stringify(Object.entries(sessionStorage));

function mockVerification() {
  mockApi("QUERY", "/claims/claim-1", () => dataResponse(CLAIM));
  return mockApi("QUERY", "/claims/verifications", ({ body }) =>
    (body as { token: string }).token === TOKEN
      ? dataResponse(CLAIM)
      : problemResponse(404, "RESOURCE_NOT_FOUND"),
  );
}

/** 未ログインで検証用URLを開き、トークンを預けて画面を離れる。 */
async function leaveTokenBeforeLogin(token: string) {
  mockAuth();
  const { router } = await renderApp(`/claims/verify?token=${token}`);
  await waitFor(() => expect(router.state.location.href).toBe("/claims/verify"));
  expect(readStorage()).toContain(token);
  cleanup();
  document.documentElement.lang = "ja";
}

describe("落札証明の検証", () => {
  afterEach(() => vi.restoreAllMocks());

  it("URLのトークンで検証し、トークンを残さずに詳細へ移る", async () => {
    mockAuth({ accounts: ACCOUNTS });
    const calls = mockVerification();
    const { router } = await renderApp(`/claims/verify?token=${TOKEN}`);

    expect(await screen.findByText("この証明コードは有効です。")).toBeTruthy();
    expect(router.state.location.href).toBe("/claims/claim-1");
    expect(router.history.length).toBe(1);
    expect(calls.map(({ body }) => body)).toEqual([{ token: TOKEN }]);
    expect(readStorage()).not.toContain(TOKEN);
  });

  it("未ログインでは、トークンをURLから移し、検証の画面へ戻るログインを始める", async () => {
    const auth = mockAuth();
    const calls = mockVerification();
    recordPageLoads();
    const { user, router } = await renderApp(`/claims/verify?token=${TOKEN}`);

    const main = within(screen.getByRole("main"));
    const login = await main.findByRole("button", { name: "ログイン" });
    await waitFor(() => expect(router.state.location.href).toBe("/claims/verify"));
    expect(router.history.length).toBe(1);
    expect(readStorage()).toContain(TOKEN);
    expect(calls).toHaveLength(0);

    await user.click(login);
    await user.click(await screen.findByRole("button", { name: "Googleで続ける" }));
    await waitFor(() => expect(auth.signIns).toHaveLength(1));
    expect(auth.signIns[0]!.body).toMatchObject({
      callbackURL: "/claims/verify",
      newUserCallbackURL: "/claims/verify",
    });
    expect(JSON.stringify(auth.signIns[0]!.body)).not.toContain(TOKEN);
  });

  it("ログインから戻ったら、預けたトークンで検証して消す", async () => {
    await leaveTokenBeforeLogin(TOKEN);
    mockAuth({ accounts: ACCOUNTS });
    const calls = mockVerification();
    const { router } = await renderApp("/claims/verify");
    await waitFor(() => expect(router.state.location.href).toBe("/claims/claim-1"));
    expect(calls.map(({ body }) => body)).toEqual([{ token: TOKEN }]);
    expect(readStorage()).not.toContain(TOKEN);
  });

  it("無効なトークンは、値を出さずに無効と示し、URLから消す", async () => {
    mockAuth({ accounts: ACCOUNTS });
    mockVerification();
    const { router } = await renderApp("/claims/verify?token=clm_unknown");

    expect((await screen.findByRole("alert")).textContent).toContain("この証明コードは無効です");
    await waitFor(() => expect(router.state.location.href).toBe("/claims/verify"));
    expect(document.body.textContent).not.toContain("clm_unknown");
    expect(screen.getByRole("textbox", { name: "証明コード" })).toBeTruthy();
  });

  it("預けたトークンが無効なら、消して無効と示す", async () => {
    await leaveTokenBeforeLogin("clm_unknown");
    mockAuth({ accounts: ACCOUNTS });
    const calls = mockVerification();
    await renderApp("/claims/verify");

    expect((await screen.findByRole("alert")).textContent).toContain("この証明コードは無効です");
    expect(calls.map(({ body }) => body)).toEqual([{ token: "clm_unknown" }]);
    expect(readStorage()).not.toContain("clm_unknown");
  });

  it("預けたトークンの検証が通信の失敗で終わったら、残してやり直せる", async () => {
    await leaveTokenBeforeLogin(TOKEN);
    mockAuth({ accounts: ACCOUNTS });
    mockApi("QUERY", "/claims/claim-1", () => dataResponse(CLAIM));
    let isOffline = true;
    mockApi("QUERY", "/claims/verifications", () =>
      isOffline ? Response.error() : dataResponse(CLAIM),
    );
    const { user, router } = await renderApp("/claims/verify");

    const alert = await screen.findByRole("alert", {}, { timeout: 10_000 });
    expect(alert.textContent).toContain("サーバーに接続できませんでした。");
    expect(readStorage()).toContain(TOKEN);
    isOffline = false;
    await user.click(screen.getByRole("button", { name: "再読み込み" }));
    await waitFor(() => expect(router.state.location.href).toBe("/claims/claim-1"));
    expect(readStorage()).not.toContain(TOKEN);
  }, 15_000);

  it("検証できなかったときは、トークンを保ってやり直せる", async () => {
    mockAuth({ accounts: ACCOUNTS });
    mockApi("QUERY", "/claims/claim-1", () => dataResponse(CLAIM));
    let isLimited = true;
    mockApi("QUERY", "/claims/verifications", () =>
      isLimited ? problemResponse(429, "RATE_LIMITED") : dataResponse(CLAIM),
    );
    const { user, router } = await renderApp(`/claims/verify?token=${TOKEN}`);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("操作の回数が多すぎます。");
    expect(alert.textContent).not.toContain(TOKEN);
    isLimited = false;
    await user.click(screen.getByRole("button", { name: "再読み込み" }));
    await waitFor(() => expect(router.state.location.href).toBe("/claims/claim-1"));
  });

  it.each([
    ["証明コード", TOKEN],
    ["前置きの付いたコード", ` 落札証明コード: ${TOKEN} `],
    ["検証用URL", `https://markets.freeism.app/claims/verify?token=${TOKEN}`],
    ["かっこで囲んだURL", `<https://markets.freeism.app/claims/verify?token=${TOKEN}>`],
    ["後ろに文が続くコード", `落札証明コード: ${TOKEN} です。よろしくお願いします。`],
    [
      "注文メモの全体",
      `配送希望: 午前中\n落札証明: https://markets.freeism.app/claims/verify?token=${TOKEN}\n備考: 置き配`,
    ],
  ])("貼り付けた%sで検証する", async (_, text) => {
    mockAuth({ accounts: ACCOUNTS });
    const calls = mockVerification();
    const { user, router } = await renderApp("/claims/verify");

    const input = await screen.findByRole("textbox", { name: "証明コード" });
    await user.click(screen.getByRole("button", { name: "検証" }));
    expect(await screen.findByText("入力してください。")).toBeTruthy();
    await user.click(input);
    await user.paste(text);
    await user.click(screen.getByRole("button", { name: "検証" }));

    await waitFor(() => expect(router.state.location.href).toBe("/claims/claim-1"));
    expect(calls.map(({ body }) => body)).toEqual([{ token: TOKEN }]);
  });

  it("証明コードを含まない文字は、送らずに無効と示す", async () => {
    mockAuth({ accounts: ACCOUNTS });
    const calls = mockVerification();
    const { user } = await renderApp("/claims/verify");

    await user.click(await screen.findByRole("textbox", { name: "証明コード" }));
    await user.paste("配送希望: 午前中");
    await user.click(screen.getByRole("button", { name: "検証" }));

    expect(await screen.findByText("この証明コードは無効です")).toBeTruthy();
    expect(calls).toHaveLength(0);
  });
});
