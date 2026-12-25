import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vite-plus/test";

import type { OAuthConsentPreview } from "../../../shared/contracts/oauth-consent";
import { problemResponse } from "../../test/support/api-responses";
import { openBrowserLocation } from "../../test/support/browser-location";
import { mockSignedIn, server } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";

/**
 * OAuth Providerが同意画面へ付ける、署名付きのクエリ。
 */
const SIGNED_QUERY = new URLSearchParams([
  ["client_id", "client_1"],
  ["scope", "openid profile offline_access points:read points:edit"],
  ["exp", "1700000600"],
  ["ba_param", "client_id"],
  ["ba_param", "exp"],
  ["ba_param", "scope"],
  ["sig", "signature_1"],
]).toString();

/**
 * 表示前の確認の既定の結果。
 */
const PREVIEW: OAuthConsentPreview = {
  client: {
    clientId: "client_1",
    name: "Freeism Markets",
    uri: "https://markets.example.com/about",
    description: "落札の支払いにポイントを使います。",
  },
  redirectOrigin: "https://markets.example.com",
  scopes: ["openid", "profile", "offline_access", "points:read", "points:edit"],
  providesDisplayName: true,
};

afterEach(() => {
  openBrowserLocation("/");
});

/**
 * 表示前の確認を、指定した結果で応答し、送った本文を記録する。
 */
function mockPreview(preview: OAuthConsentPreview = PREVIEW) {
  const bodies: unknown[] = [];
  server.use(
    http.all("/api/v1/me/oauth-consent/preview", async ({ request }) => {
      bodies.push({ method: request.method, body: await request.json() });
      return HttpResponse.json({ data: preview, meta: { requestId: "req_1" } });
    }),
  );
  return bodies;
}

/**
 * 同意の確定の本文を記録する。
 * 画面を移さないよう、`redirect: false`で応答する。
 */
function captureConsent() {
  const bodies: unknown[] = [];
  server.use(
    http.post("/api/auth/oauth2/consent", async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json({ url: "https://markets.example.com/callback", redirect: false });
    }),
  );
  return bodies;
}

/**
 * 同意画面を、ブラウザの画面のURLにもして描画する。
 */
function renderConsentPage(options?: Parameters<typeof renderRoute>[1]) {
  openBrowserLocation(`/oauth/consent?${SIGNED_QUERY}`);
  return renderRoute(`/oauth/consent?${SIGNED_QUERY}`, options);
}

/**
 * 外部アプリの認可の同意画面を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#同意と連携の開始
 * @see ./consent.tsx
 */
describe("OAuthの同意画面", () => {
  it("署名付きのクエリで表示前の確認を取得し、アプリの公開情報・戻り先・ログイン中の本人を表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    const bodies = mockPreview();
    renderConsentPage();

    expect(
      await screen.findByRole("heading", {
        name: "「Freeism Markets」が、あなたのPointsアカウントの利用を求めています。",
      }),
    ).toBeTruthy();
    expect(screen.getByText("落札の支払いにポイントを使います。")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "https://markets.example.com/about" }).getAttribute("href"),
    ).toBe("https://markets.example.com/about");
    expect(screen.getByText("https://markets.example.com", { exact: true })).toBeTruthy();
    const account = screen.getByRole("list", { name: "ログイン中のアカウント" });
    expect(account.textContent).toContain("山田");
    expect(account.textContent).toContain("ユーザーID：user_1");
    expect(bodies).toEqual([{ method: "QUERY", body: { oauthQuery: SIGNED_QUERY } }]);
  });

  it("scopeごとの委任の内容と、引き落とし・表示名の提供・更新の継続を説明する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockPreview();
    renderConsentPage();

    const items = (await screen.findAllByRole("listitem")).map((item) => item.textContent);
    expect(items).toEqual(
      expect.arrayContaining([
        expect.stringContaining("あなたを識別する"),
        expect.stringContaining("連携を更新して使い続けます"),
        expect.stringContaining("非公開の情報"),
        expect.stringContaining("落札の支払いでの引き落とし"),
      ]),
    );
    expect(items.join()).not.toContain("管理者として変更する");
    expect(screen.getByText(/プロフィールを非公開にしていても提供します/)).toBeTruthy();
  });

  it("表示名を求めない要求では、表示名の提供を説明しない", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockPreview({ ...PREVIEW, scopes: ["openid"], providesDisplayName: false });
    renderConsentPage();

    await screen.findByText("あなたを識別する");

    expect(screen.queryByText(/表示名を、このアプリへ提供します/)).toBeNull();
  });

  it.each([
    ["許可する", true],
    ["拒否する", false],
  ])("%sと、署名付きのクエリを付けて標準の同意を確定する", async (button, accept) => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockPreview();
    const bodies = captureConsent();
    renderConsentPage();

    await user.click(await screen.findByRole("button", { name: button }));

    await expect.poll(() => bodies).toEqual([{ accept, oauth_query: SIGNED_QUERY }]);
    expect((screen.getByRole("button", { name: "許可する" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("確定できなければ、連携先のアプリからのやり直しを案内し、もう一度押せる", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockPreview();
    server.use(
      http.post("/api/auth/oauth2/consent", () =>
        HttpResponse.json({ error: "invalid_signature" }, { status: 400 }),
      ),
    );
    renderConsentPage();

    await user.click(await screen.findByRole("button", { name: "許可する" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "連携先のアプリから最初からやり直してください",
    );
    expect((screen.getByRole("button", { name: "許可する" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("改変・期限切れのクエリでは、やり直しを案内し、許可・拒否のボタンを出さない", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    server.use(
      http.all("/api/v1/me/oauth-consent/preview", () =>
        problemResponse(400, { code: "OAUTH_QUERY_INVALID" }),
      ),
    );
    renderConsentPage();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "連携先のアプリから最初からやり直してください",
    );
    expect(screen.queryByRole("button", { name: "許可する" })).toBeNull();
  });

  it("未ログインでは、表示前の確認を取得せず、ログインを案内する", async () => {
    const bodies = mockPreview();
    renderConsentPage();

    expect(await screen.findByText("この画面を使うには、ログインしてください。")).toBeTruthy();
    expect(bodies).toEqual([]);
  });

  it("英語では、英語で説明する", async () => {
    mockSignedIn({ id: "user_1", name: "Yamada" });
    mockPreview();
    renderConsentPage({ language: "en" });

    expect(await screen.findByText(/debits to pay for won auctions/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Allow" })).toBeTruthy();
  });
});
