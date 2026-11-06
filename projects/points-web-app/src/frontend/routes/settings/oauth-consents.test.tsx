import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { problemResponse } from "../../test/support/api-responses";
import { expectFocusOn } from "../../test/support/focus";
import { mockSignedIn, server } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";

/**
 * Better Authの標準の`getOAuthConsents`の1件を作る。
 */
function consentRow(id: string, clientId: string, scopes: string[]) {
  return {
    id,
    clientId,
    userId: "user_1",
    referenceId: null,
    resources: null,
    requestedUserInfoClaims: null,
    scopes,
    createdAt: "2026-03-04T05:06:07.000Z",
    updatedAt: "2026-03-04T05:06:07.000Z",
  };
}

/**
 * ログイン中の本人と、同意の一覧と取り消しを置き換える。
 * 取り消した同意は、その後の一覧に含めない。
 */
function signInWithConsents() {
  mockSignedIn({ id: "user_1", name: "山田" });
  let consents = [
    consentRow("consent_1", "client_markets", ["openid", "profile", "points:read"]),
    consentRow("consent_2", "client_other", ["openid", "points:edit"]),
  ];
  const deletions: unknown[] = [];
  server.use(
    http.get("/api/auth/oauth2/get-consents", () => HttpResponse.json(consents)),
    http.post("/api/auth/oauth2/delete-consent", async ({ request }) => {
      const body = (await request.json()) as { id: string };
      deletions.push(body);
      consents = consents.filter((consent) => consent.id !== body.id);
      return HttpResponse.json(null);
    }),
  );
  return deletions;
}

/**
 * 許可したアプリの画面の、一覧・取り消しの確認と確定・失敗の表示を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携解除と外部失効
 * @see ./oauth-consents.tsx
 */
describe("許可したアプリ", () => {
  it("同意ごとにClient ID・許可した内容・許可した日時を表示する", async () => {
    signInWithConsents();
    renderRoute("/settings/oauth-consents");

    const items = within(await screen.findByRole("list", { name: "許可したアプリ" })).getAllByRole(
      "listitem",
    );
    expect(items).toHaveLength(2);
    expect(items[0]!.textContent).toContain("client_markets");
    expect(items[0]!.textContent).toContain("points:read");
    expect(items[0]!.textContent).toContain("2026/03/04 05:06 UTC");
  });

  it("同意がなければ、ないことを示す", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    server.use(http.get("/api/auth/oauth2/get-consents", () => HttpResponse.json([])));
    renderRoute("/settings/oauth-consents");

    expect(await screen.findByText("許可したアプリはありません。")).toBeTruthy();
  });

  it("取り消しは確認してから送り、取り消したことを案内して一覧から外す", async () => {
    const user = userEvent.setup();
    const deletions = signInWithConsents();
    renderRoute("/settings/oauth-consents");

    const [first] = within(
      await screen.findByRole("list", { name: "許可したアプリ" }),
    ).getAllByRole("listitem");
    await user.click(within(first!).getByRole("button", { name: "取り消す" }));
    const dialog = await screen.findByRole("alertdialog", { name: "許可を取り消しますか" });
    expect(dialog.textContent).toContain("client_markets");
    expect(deletions).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "取り消す" }));

    const notice = await screen.findByText("許可を取り消しました。");
    expectFocusOn(notice);
    expect(deletions).toEqual([{ id: "consent_1" }]);
    await expect.poll(() => screen.queryByText("client_markets")).toBeNull();
  });

  it("確認で取りやめると、取り消しを送らない", async () => {
    const user = userEvent.setup();
    const deletions = signInWithConsents();
    renderRoute("/settings/oauth-consents");

    const [first] = within(
      await screen.findByRole("list", { name: "許可したアプリ" }),
    ).getAllByRole("listitem");
    await user.click(within(first!).getByRole("button", { name: "取り消す" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "やめる" }),
    );

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(deletions).toEqual([]);
  });

  it("取り消しに失敗したら、失敗を示して一覧を残す", async () => {
    const user = userEvent.setup();
    signInWithConsents();
    server.use(
      http.post("/api/auth/oauth2/delete-consent", () =>
        problemResponse(429, { code: "RATE_LIMITED" }, { "Retry-After": "30" }),
      ),
    );
    renderRoute("/settings/oauth-consents");

    const [first] = within(
      await screen.findByRole("list", { name: "許可したアプリ" }),
    ).getAllByRole("listitem");
    await user.click(within(first!).getByRole("button", { name: "取り消す" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "取り消す" }),
    );

    expect((await screen.findByRole("alert")).textContent).toContain("回数");
    expect(screen.getByText("client_markets")).toBeTruthy();
  });

  it("一覧を取得できなければ、失敗と再読み込みの操作を示す", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    server.use(http.get("/api/auth/oauth2/get-consents", () => HttpResponse.error()));
    renderRoute("/settings/oauth-consents");

    expect((await screen.findByRole("alert")).textContent).toContain("通信できませんでした");
    expect(screen.getByRole("button", { name: "再読み込み" })).toBeTruthy();
  });
});
