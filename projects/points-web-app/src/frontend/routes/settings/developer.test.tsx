import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import type { OAuthClient } from "../../../shared/contracts/oauth-clients";
import { bodyOf, mockApi, problemResponse } from "../../test/support/api-responses";
import { mockSignedIn, server } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";

/**
 * Ed25519の公開鍵のJWKS。
 */
const JWKS = { keys: [{ kty: "OKP", crv: "Ed25519", x: "A".repeat(43), kid: "key-1" }] };

/**
 * 管理しているOAuthクライアントの1件。
 */
function clientOf(overrides: Partial<OAuthClient> = {}): OAuthClient {
  return {
    clientId: "client_1",
    name: "Markets",
    uri: "https://markets.example.com",
    description: "出品のアプリ",
    redirectUris: ["https://markets.example.com/callback", "http://localhost:5173/callback"],
    jwks: JWKS,
    status: "ACTIVE",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-02-01T00:00:00.000Z",
    admins: [{ userId: "user_1", name: "山田", addedAt: "2026-01-01T00:00:00.000Z" }],
    ...overrides,
  };
}

/**
 * ログイン中の本人`user_1`と、OAuthクライアントの一覧・登録と、送信済みのお知らせの一覧を置き換える。
 * 一覧は、呼び出し側が`clients`の配列を変えると、次の取得からその内容を返す。
 * OAuthクライアントの一覧・登録へ送った本文を順に記録した配列を返す。
 */
function mockClients(clients: OAuthClient[], respondCreate = () => clientOf()) {
  mockSignedIn({ id: "user_1", name: "山田" });
  mockApi("/announcements", () => HttpResponse.json(bodyOf([])));
  return mockApi("/oauth-clients", (_body, request) =>
    request.method === "QUERY"
      ? HttpResponse.json(bodyOf(clients))
      : HttpResponse.json(bodyOf(respondCreate()), { status: 201 }),
  );
}

/**
 * 1件のクライアントの管理を開く。
 */
async function openManagement(user: ReturnType<typeof userEvent.setup>, name = "Markets") {
  await user.click(await screen.findByRole("button", { name: `${name}を管理する` }));
}

/**
 * 開発者向けの画面の、OAuthクライアントの登録・一覧・更新・停止・削除を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 * @see ./developer.tsx
 */
describe("開発者向け", () => {
  it("管理しているクライアントを、接続情報と状態で表示し、設定のタブで選ぶ", async () => {
    const requests = mockClients([clientOf({ status: "INACTIVE" })]);
    renderRoute("/settings/developer");

    const article = await screen.findByRole("article", { name: "Markets" });
    expect(within(article).getByText("client_1")).toBeTruthy();
    expect(within(article).getByText("一時停止中")).toBeTruthy();
    expect(within(article).getByText("https://markets.example.com/callback")).toBeTruthy();
    expect(within(article).getByText("key-1")).toBeTruthy();
    expect(
      within(screen.getByRole("tablist", { name: "設定の画面" })).getByRole("tab", {
        selected: true,
      }).textContent,
    ).toBe("開発者向け");
    expect(requests[0]).toEqual({});
  });

  it("入力を検査してから登録し、発行したClient IDを示す", async () => {
    const user = userEvent.setup();
    const requests = mockClients([], () => clientOf({ clientId: "client_new" }));
    renderRoute("/settings/developer");

    await user.type(await screen.findByRole("textbox", { name: "アプリ名" }), "Markets");
    await user.type(
      screen.getByLabelText("リダイレクトURL"),
      "https://markets.example.com/callback{enter}http://localhost:5173/callback",
    );
    await user.click(screen.getByLabelText("公開鍵（JWKS）"));
    await user.paste("{not json");
    await user.click(screen.getByRole("button", { name: "登録する" }));
    expect(await screen.findByText(/公開鍵は\{"keys":\[\.\.\.\]\}の形のJSONで/)).toBeTruthy();

    await user.clear(screen.getByLabelText("公開鍵（JWKS）"));
    await user.click(screen.getByLabelText("公開鍵（JWKS）"));
    await user.paste(JSON.stringify(JWKS));
    await user.click(screen.getByRole("button", { name: "登録する" }));

    const notice = await screen.findByText("OAuthクライアントを登録しました。");
    await waitFor(() => expect(document.activeElement?.contains(notice)).toBe(true));
    expect(screen.getByText("client_new")).toBeTruthy();
    expect(requests.filter((body) => "name" in body)).toEqual([
      {
        name: "Markets",
        redirectUris: ["https://markets.example.com/callback", "http://localhost:5173/callback"],
        jwks: JWKS,
      },
    ]);
  });

  it("登録できないリダイレクトURLは、登録の前に示す", async () => {
    const user = userEvent.setup();
    const requests = mockClients([]);
    renderRoute("/settings/developer");

    await user.type(await screen.findByRole("textbox", { name: "アプリ名" }), "Markets");
    await user.type(screen.getByLabelText("リダイレクトURL"), "https://localhost/callback");
    await user.click(screen.getByLabelText("公開鍵（JWKS）"));
    await user.paste(JSON.stringify(JWKS));
    await user.click(screen.getByRole("button", { name: "登録する" }));

    expect(await screen.findByText(/リダイレクトURLは1行に1件/)).toBeTruthy();
    expect(requests.filter((body) => "name" in body)).toEqual([]);
  });

  it("管理できる件数の上限に達していたら、その理由を示す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/oauth-clients", (_body, request) =>
      request.method === "QUERY"
        ? HttpResponse.json(bodyOf([]))
        : problemResponse(409, { code: "OAUTH_CLIENT_LIMIT_REACHED" }),
    );
    renderRoute("/settings/developer");

    await user.type(await screen.findByRole("textbox", { name: "アプリ名" }), "Markets");
    await user.type(screen.getByLabelText("リダイレクトURL"), "https://markets.example.com/cb");
    await user.click(screen.getByLabelText("公開鍵（JWKS）"));
    await user.paste(JSON.stringify(JWKS));
    await user.click(screen.getByRole("button", { name: "登録する" }));

    expect(
      await screen.findByText("登録できるOAuthクライアントの数が上限に達しています。"),
    ).toBeTruthy();
  });

  it("変えた項目だけを送って更新する", async () => {
    const user = userEvent.setup();
    mockClients([clientOf()]);
    const patches = mockApi("/oauth-clients/client_1", () =>
      HttpResponse.json(bodyOf(clientOf({ name: "Markets 2" }))),
    );
    renderRoute("/settings/developer");

    await openManagement(user);
    const form = await screen.findByRole("form", { name: "Marketsの設定" });
    await user.clear(within(form).getByLabelText("アプリ名"));
    await user.type(within(form).getByLabelText("アプリ名"), "Markets 2");
    await user.clear(within(form).getByLabelText("説明文"));
    await user.click(within(form).getByRole("button", { name: "保存" }));

    expect(await screen.findByText("保存しました。")).toBeTruthy();
    expect(patches).toEqual([{ name: "Markets 2", description: "" }]);
  });

  it("一時停止を確認してから停止し、完了を伝える", async () => {
    const user = userEvent.setup();
    mockClients([clientOf()]);
    const patches = mockApi("/oauth-clients/client_1", () =>
      HttpResponse.json(bodyOf(clientOf({ status: "INACTIVE" }))),
    );
    renderRoute("/settings/developer");

    await openManagement(user);
    await user.click(await screen.findByRole("button", { name: "一時停止する" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/発行済みのAccess Tokenは期限/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "一時停止する" }));

    expect(await screen.findByText("OAuthクライアントを一時停止しました。")).toBeTruthy();
    expect(patches).toEqual([{ status: "INACTIVE" }]);
  });

  it("停止中のクライアントは、確認なしに再開し、完了を伝える", async () => {
    const user = userEvent.setup();
    mockClients([clientOf({ status: "INACTIVE" })]);
    const patches = mockApi("/oauth-clients/client_1", () =>
      HttpResponse.json(bodyOf(clientOf({ status: "ACTIVE" }))),
    );
    renderRoute("/settings/developer");

    await openManagement(user);
    await user.click(await screen.findByRole("button", { name: "再開する" }));

    const notice = await screen.findByText("OAuthクライアントを再開しました。");
    await waitFor(() => expect(notice.closest("[tabindex='-1']")).toBe(document.activeElement));
    expect(patches).toEqual([{ status: "ACTIVE" }]);
  });

  it("管理の区画は開くまで中身を描かず、開いた後はタブを移っても入力を残し、選んでいないタブを隠す", async () => {
    const user = userEvent.setup();
    mockClients([clientOf()]);
    const announcements = mockApi("/announcements", () => HttpResponse.json(bodyOf([])));
    renderRoute("/settings/developer");

    await screen.findByRole("article", { name: "Markets" });
    expect(screen.queryByLabelText("タイトル（日本語）")).toBeNull();
    await openManagement(user);
    const tabs = await screen.findByRole("tablist", { name: "Marketsを管理する" });
    await user.click(within(tabs).getByRole("tab", { name: "お知らせ" }));
    await user.type(await screen.findByLabelText("タイトル（日本語）"), "メンテナンス");
    await user.click(within(tabs).getByRole("tab", { name: "設定" }));

    // 選んでいないタブのパネルは、操作できない`inert`にし、`data-inert`で見た目からも隠す。
    const hiddenPanel = screen.getByLabelText("タイトル（日本語）").closest("[inert]");
    expect(hiddenPanel?.getAttribute("data-inert")).toBe("true");
    expect(hiddenPanel?.classList.contains("data-inert:hidden")).toBe(true);
    await user.click(within(tabs).getByRole("tab", { name: "お知らせ" }));
    expect((screen.getByLabelText("タイトル（日本語）") as HTMLInputElement).value).toBe(
      "メンテナンス",
    );
    expect(announcements).toEqual([{ targetType: "OAUTH_CLIENT", targetId: "client_1" }]);
  });

  it("管理者から抜けると、一覧の上で完了を伝える", async () => {
    const user = userEvent.setup();
    const clients = [clientOf()];
    mockClients(clients);
    const leaves: string[] = [];
    server.use(
      http.delete("/api/v1/oauth-clients/client_1/admins/user_1", ({ request }) => {
        leaves.push(request.url);
        clients.length = 0;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderRoute("/settings/developer");

    await openManagement(user);
    const tabs = await screen.findByRole("tablist", { name: "Marketsを管理する" });
    await user.click(within(tabs).getByRole("tab", { name: "管理者" }));
    await user.click(await screen.findByRole("button", { name: "管理者から抜ける" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "管理者から抜ける" }));

    const notice = await screen.findByText("OAuthクライアントの管理者から抜けました。");
    await waitFor(() => expect(notice.closest("[tabindex='-1']")).toBe(document.activeElement));
    expect(await screen.findByText("管理しているOAuthクライアントはありません。")).toBeTruthy();
    expect(leaves).toHaveLength(1);
  });

  it("削除を確認してから削除し、続けて削除しても、そのたびに完了を伝える", async () => {
    const user = userEvent.setup();
    const clients = [clientOf(), clientOf({ clientId: "client_2", name: "Docs" })];
    mockClients(clients);
    const deletes: string[] = [];
    server.use(
      http.delete("/api/v1/oauth-clients/:clientId", ({ params }) => {
        deletes.push(String(params.clientId));
        clients.splice(
          clients.findIndex((client) => client.clientId === params.clientId),
          1,
        );
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderRoute("/settings/developer");

    for (const name of ["Markets", "Docs"]) {
      await openManagement(user, name);
      const article = screen.getByRole("article", { name });
      await user.click(await within(article).findByRole("button", { name: "削除する" }));
      const dialog = await screen.findByRole("alertdialog");
      await user.click(within(dialog).getByRole("button", { name: "削除する" }));

      await waitFor(() => expect(screen.queryByRole("article", { name })).toBeNull());
      await waitFor(() =>
        expect(
          screen.getByText("OAuthクライアントを削除しました。").closest("[tabindex='-1']"),
        ).toBe(document.activeElement),
      );
    }
    expect(deletes).toEqual(["client_1", "client_2"]);
  });

  it("所属していない全体管理者には、アプリ情報の変更を出さず、状態の変更と削除だけを置く", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "admin_1", name: "管理者", role: "appAdmin" });
    mockApi("/announcements", () => HttpResponse.json(bodyOf([])));
    mockApi("/oauth-clients", () => HttpResponse.json(bodyOf([clientOf()])));
    renderRoute("/settings/developer");

    await openManagement(user);
    expect(await screen.findByRole("button", { name: "一時停止する" })).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Marketsの設定" })).toBeNull();
  });
});
