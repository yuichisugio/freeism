import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import type { AdminAccountsConnection } from "../../../shared/contracts/accounts-connections";
import { bodyOf, mockApi, problemResponse } from "../../test/support/api-responses";
import { expectFocusOn } from "../../test/support/focus";
import { mockSignedIn } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";

/**
 * 署名用の公開JWK。
 */
const SIGNING_JWK = {
  kty: "OKP",
  crv: "Ed25519",
  x: "A".repeat(43),
  kid: "acon-key",
  alg: "EdDSA",
  use: "sig",
} as const;

/**
 * 全体管理者に返す接続先の1件。
 * 既定は登録待ちとする。
 */
function connectionOf(overrides: Partial<AdminAccountsConnection> = {}): AdminAccountsConnection {
  return {
    id: "acon_1",
    origin: "https://accounts.example.com",
    displayName: "Freeism Accounts",
    status: "PENDING_CLIENT_REGISTRATION",
    version: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    clientId: null,
    registration: {
      applicationName: "Freeism Points",
      applicationUrl: "https://points.freeism.app",
      redirectUri: "https://points.freeism.app/api/auth/callback/accounts-acon_1",
      jwks: { keys: [SIGNING_JWK] },
    },
    ...overrides,
  };
}

/**
 * 全体管理者のログインと、接続先の一覧・作成を置き換える。
 * 送った本文を順に記録した配列を返す。
 */
function mockConnections(
  connections: AdminAccountsConnection[],
  respondCreate: () => Response = () => HttpResponse.json(bodyOf(connectionOf()), { status: 201 }),
) {
  mockSignedIn({ id: "user_1", name: "山田", role: "appAdmin" });
  const lists = mockApi("/accounts-connections", () => HttpResponse.json(bodyOf(connections)));
  const creates = mockApi("/admin/accounts-connections", respondCreate);
  return { lists, creates };
}

/**
 * 接続先Accountsの管理の画面の、一覧・作成・有効化・取り下げを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 * @see ./accounts-connections.tsx
 */
describe("接続先Accountsの管理", () => {
  it("全状態の接続先を、Accountsへ登録する情報と一緒に表示する", async () => {
    const { lists } = mockConnections([
      connectionOf(),
      connectionOf({
        id: "acon_2",
        displayName: "Old Accounts",
        status: "WITHDRAWN",
        registration: null,
      }),
    ]);
    renderRoute("/admin/accounts-connections");

    const pending = await screen.findByRole("article", { name: "Freeism Accounts" });
    expect(within(pending).getByText("登録待ち")).toBeTruthy();
    expect(within(pending).getByText("Freeism Points")).toBeTruthy();
    expect(
      within(pending).getByText("https://points.freeism.app/api/auth/callback/accounts-acon_1"),
    ).toBeTruthy();
    expect(within(pending).getByText(/"kid": "acon-key"/)).toBeTruthy();
    const withdrawn = screen.getByRole("article", { name: "Old Accounts" });
    expect(within(withdrawn).getByText("取り下げ済み")).toBeTruthy();
    expect(within(withdrawn).queryByRole("button", { name: "取り下げる" })).toBeNull();
    expect(lists).toEqual([{}]);
  });

  it("originと表示名で接続先を追加し、追加の失敗は理由を示す", async () => {
    const user = userEvent.setup();
    let creates = 0;
    const { creates: bodies } = mockConnections([], () => {
      creates += 1;
      return creates === 1
        ? problemResponse(422, { code: "ACCOUNTS_DISCOVERY_INVALID" })
        : HttpResponse.json(bodyOf(connectionOf()), { status: 201 });
    });
    renderRoute("/admin/accounts-connections");

    await user.type(await screen.findByLabelText("origin"), "https://accounts.example.com");
    await user.type(screen.getByLabelText("表示名"), "Freeism Accounts");
    await user.click(screen.getByRole("button", { name: "追加する" }));
    expect(await screen.findByText("接続先の公開情報を確認できませんでした。")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "追加する" }));
    const notice = await screen.findByText(/接続先を追加しました。/);
    await waitFor(() => expectFocusOn(notice));
    expect(bodies).toEqual([
      { origin: "https://accounts.example.com", displayName: "Freeism Accounts" },
      { origin: "https://accounts.example.com", displayName: "Freeism Accounts" },
    ]);
  });

  it("登録待ちの接続先は、Client IDを入れて今の更新番号で有効にする", async () => {
    const user = userEvent.setup();
    mockConnections([connectionOf()]);
    const patches = mockApi("/admin/accounts-connections/acon_1", () =>
      HttpResponse.json(
        bodyOf(connectionOf({ status: "ACTIVE", clientId: "client-abc", version: 2 })),
      ),
    );
    renderRoute("/admin/accounts-connections");

    const article = await screen.findByRole("article", { name: "Freeism Accounts" });
    await user.type(within(article).getByLabelText("Client ID"), " client-abc ");
    await user.click(within(article).getByRole("button", { name: "有効にする" }));

    expect(await screen.findByText("接続先を有効にしました。")).toBeTruthy();
    expect(patches).toEqual([{ status: "ACTIVE", expectedVersion: 1, clientId: "client-abc" }]);
  });

  it("有効化でToken取得が拒否されたら、その理由を示す", async () => {
    const user = userEvent.setup();
    mockConnections([connectionOf()]);
    mockApi("/admin/accounts-connections/acon_1", () =>
      problemResponse(422, { code: "ACCOUNTS_CLIENT_VERIFICATION_FAILED" }),
    );
    renderRoute("/admin/accounts-connections");

    const article = await screen.findByRole("article", { name: "Freeism Accounts" });
    await user.type(within(article).getByLabelText("Client ID"), "client-abc");
    await user.click(within(article).getByRole("button", { name: "有効にする" }));

    expect(
      await within(article).findByText("接続先のクライアントを確認できませんでした。"),
    ).toBeTruthy();
  });

  it("利用可能な接続先を、確認してから今の更新番号で取り下げる", async () => {
    const user = userEvent.setup();
    mockConnections([connectionOf({ status: "ACTIVE", clientId: "client-abc", version: 2 })]);
    const patches = mockApi("/admin/accounts-connections/acon_1", () =>
      HttpResponse.json(
        bodyOf(connectionOf({ status: "WITHDRAWN", version: 3, registration: null })),
      ),
    );
    renderRoute("/admin/accounts-connections");

    const article = await screen.findByRole("article", { name: "Freeism Accounts" });
    expect(within(article).getByText("client-abc")).toBeTruthy();
    await user.click(within(article).getByRole("button", { name: "取り下げる" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "取り下げる" }));

    expect(await screen.findByText("接続先を取り下げました。")).toBeTruthy();
    expect(patches).toEqual([{ status: "WITHDRAWN", expectedVersion: 2 }]);
  });

  it("全体管理者でなければ、権限がないことを示し、APIを呼ばない", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    const lists = mockApi("/accounts-connections", () => HttpResponse.json(bodyOf([])));
    renderRoute("/admin/accounts-connections");

    expect(await screen.findByText("この操作を行う権限がありません。")).toBeTruthy();
    expect(lists).toEqual([]);
  });
});
