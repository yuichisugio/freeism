import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { AccountsConnection } from "../../../shared/contracts/accounts-connections";
import type { ClaimPreview, ClaimResult } from "../../../shared/contracts/claims";
import type { ProfileConnectionItem } from "../../../shared/contracts/user-profile";
import { bodyOf, mockApi, problemResponse } from "../../test/support/api-responses";
import { mockSignedIn, server } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";
import { ownProfileFactory } from "../../test/support/settings-factories";

/**
 * 連携の一覧に使う、Accountsの接続先のorigin。
 */
const ORIGIN = "https://accounts.example";

/**
 * 有効な接続先。
 */
const activeConnection: AccountsConnection = {
  id: "connection_1",
  origin: ORIGIN,
  displayName: "Freeism Accounts",
  status: "ACTIVE",
  version: 1,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/**
 * 本人の連携情報の1件を作る。
 * 既定は、有効な接続先で外部アカウントを1件提供中の連携とする。
 */
function connectionItem(overrides: Partial<ProfileConnectionItem> = {}): ProfileConnectionItem {
  return {
    id: "link_1",
    accountsOrigin: ORIGIN,
    accountsServiceName: "Freeism Accounts",
    accountsUserId: "accounts_user_1",
    accountsProfileUrl: `${ORIGIN}/profiles/accounts_user_1`,
    provisionStatus: "PROVIDED",
    externalAccounts: [
      {
        service: "GitHub",
        displayName: "yamada",
        identifiers: [{ type: "provider_username", provider: "github", username: "yamada" }],
        verificationStatus: "verified",
        verifications: [{ method: "oauth", verifiedAt: "2026-05-01T00:00:00.000Z" }],
        linkedAt: "2026-05-01T00:00:00.000Z",
      },
    ],
    externalAccountsFetchedAt: "2026-06-07T08:09:00.000Z",
    ...overrides,
  };
}

/**
 * 確定した受領の応答を作る。
 */
function claimResult(overrides: Partial<ClaimResult> = {}): ClaimResult {
  return {
    claimedCount: 2,
    byEvaluationCriterion: [
      {
        evaluationCriterionId: "criterion_1",
        claimAmount: "15",
        positiveCount: 2,
        negativeCount: 0,
        totalCount: 2,
        distributionDeltaAmount: "-1.5",
      },
    ],
    completion: "COMPLETED",
    ...overrides,
  };
}

/**
 * 手動の受け取りの確認の応答。
 */
const claimPreview: ClaimPreview = {
  items: [
    {
      firstLedgerEntryId: "ledger_1",
      kind: "EVALUATION",
      evaluationCriterionId: "criterion_1",
      evaluationMonth: "2026-10",
      currentAmount: "20",
    },
    {
      firstLedgerEntryId: "ledger_2",
      kind: "DISTRIBUTION",
      evaluationCriterionId: "criterion_1",
      evaluationMonth: "2026-10",
      currentAmount: "-5",
    },
  ],
  byEvaluationCriterion: [
    {
      evaluationCriterionId: "criterion_1",
      evaluationCriterionName: "開発",
      claimAmount: "15",
      positiveCount: 1,
      negativeCount: 1,
      totalCount: 2,
      balanceBefore: "100.5",
      balanceAfter: "115.5",
    },
  ],
  validationHash: "d".repeat(64),
};

/**
 * 2件の連携。
 */
const twoConnections = () => [
  connectionItem(),
  connectionItem({ id: "link_2", accountsUserId: "accounts_user_2" }),
];

/**
 * ボタンを押せないか。
 */
function isDisabled(button: HTMLElement): boolean {
  return button.hasAttribute("disabled") || button.getAttribute("aria-disabled") === "true";
}

/**
 * ログイン中の本人と、本人の連携情報と、選べる接続先の取得を置き換える。
 * 接続先の取得の本文を記録した配列を返す。
 */
function signIn(items: ProfileConnectionItem[] = [connectionItem()]) {
  mockSignedIn({ id: "user_1", name: "山田" });
  mockApi("/users/user_1", () =>
    HttpResponse.json(bodyOf(ownProfileFactory.build({ connections: { isPublic: false, items } }))),
  );
  return mockApi("/accounts-connections", () => HttpResponse.json(bodyOf([activeConnection])));
}

/**
 * 連携の開始の要求を記録する。
 * 認証元の画面へは移らないよう、`redirect: false`で応答する。
 */
function captureLinkSocial() {
  const bodies: unknown[] = [];
  server.use(
    http.post("/api/auth/link-social", async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json({ url: `${ORIGIN}/oauth2/authorize`, redirect: false });
    }),
  );
  return bodies;
}

/**
 * 連携の一覧の、指定したAccountsのユーザーIDの連携の要素を返す。
 */
async function connectionOf(accountsUserId: string): Promise<HTMLElement> {
  const list = await screen.findByRole("list", { name: "連携中のAccounts" });
  return within(list)
    .getAllByRole("listitem")
    .find((item) => item.textContent.includes(accountsUserId))!;
}

/**
 * Accounts連携の画面の、一覧・連携の開始・callbackの結果・情報の更新と受け取り・手動の受け取り・解除を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accountsと連携
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#自動受領と再実行
 * @see ./connections.tsx
 */
describe("Accounts連携", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("連携ごとに、接続先・ユーザーID・状態・取得日時・外部アカウントとAccountsへのリンクを表示する", async () => {
    const connectionRequests = signIn([
      connectionItem(),
      connectionItem({
        id: "link_2",
        accountsUserId: "accounts_user_2",
        provisionStatus: "NOT_PROVIDED",
        externalAccounts: [],
      }),
      connectionItem({
        id: "link_3",
        accountsUserId: "accounts_user_3",
        provisionStatus: null,
        externalAccounts: null,
        externalAccountsFetchedAt: null,
      }),
    ]);
    renderRoute("/settings/connections");

    const provided = await connectionOf("accounts_user_1");
    expect(provided.textContent).toContain("Freeism Accounts");
    expect(provided.textContent).toContain(ORIGIN);
    expect(provided.textContent).toContain("提供中");
    expect(provided.textContent).toContain("2026/06/07 08:09 UTC");
    expect(provided.textContent).toContain("github: @yamada");
    expect(
      within(provided).getByRole("link", { name: "Accountsの連携の管理" }).getAttribute("href"),
    ).toBe(`${ORIGIN}/account-links`);
    expect(
      within(provided).getByRole("link", { name: "Accountsのプロフィール" }).getAttribute("href"),
    ).toBe(`${ORIGIN}/profiles/accounts_user_1`);
    expect((await connectionOf("accounts_user_2")).textContent).toContain("情報提供なし");
    expect((await connectionOf("accounts_user_3")).textContent).toContain("未取得");
    expect(connectionRequests).toEqual([{ status: ["ACTIVE"], pageSize: 100 }]);
  });

  it("選んだ接続先との連携を、この画面へ戻る絶対URLを付けて始める", async () => {
    const user = userEvent.setup();
    signIn([]);
    const bodies = captureLinkSocial();
    renderRoute("/settings/connections");

    expect(await screen.findByText("Accountsとの連携はありません。")).toBeTruthy();
    expect(screen.getByText(/負の評価を受け取ると、残高が減ります。/)).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Accountsと連携する" }));

    await expect
      .poll(() => bodies)
      .toEqual([
        expect.objectContaining({
          provider: "accounts-connection_1",
          callbackURL: `${window.location.origin}/settings/connections?accountsLinkResult=LINKED`,
          errorCallbackURL: `${window.location.origin}/settings/connections`,
        }),
      ]);
  });

  it.each([
    ["state_mismatch", "連携の手続きが途中で切れました。"],
    ["payload_expired", "連携の手続きが途中で切れました。"],
    ["account_already_linked_to_different_user", "別のPointsのユーザーに連携されています。"],
    ["access_denied", "Accountsで連携が拒否されました。"],
    ["issuer_mismatch", "Accountsと連携できませんでした。しばらく待ってから"],
  ])("callbackのerror=%sを、種類ごとの案内とエラーコードで示す", async (error, message) => {
    signIn();
    renderRoute(`/settings/connections?error=${error}`);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(message);
    expect(alert.textContent).toContain(`エラーコード：${error}`);
  });

  it("連携して戻ったら、有効な接続先の連携ごとに順に受け取りを送り、受け取った結果を示す", async () => {
    signIn([connectionItem(), connectionItem({ id: "link_2", accountsUserId: "accounts_user_2" })]);
    const keys: (string | null)[] = [];
    const claims = mockApi("/me/claims", (_body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return HttpResponse.json(bodyOf(claimResult()), { status: 201 });
    });
    renderRoute("/settings/connections?accountsLinkResult=LINKED");

    const notice = await screen.findByText(
      "Accountsと連携しました。情報を取得して、未受領のポイントを受け取ります。",
    );
    expect(notice.closest("[tabindex='-1']")).toBe(document.activeElement);
    await expect
      .poll(() => claims)
      .toEqual([{ accountsLinkId: "link_1" }, { accountsLinkId: "link_2" }]);
    expect(new Set(keys).size).toBe(2);
    const first = await connectionOf("accounts_user_1");
    expect(await within(first).findByText("情報を更新し、2件を受け取りました。")).toBeTruthy();
    expect(first.textContent).toContain("開発");
    expect(first.textContent).toContain("-1.5");
    expect(first.textContent).toContain(
      "後から届いた評価や訂正で、新たに受け取れる分が生まれることがあります。",
    );
    expect(first.textContent).not.toContain("すべて受領済み");
    // 自動の受け取りの結果は、連携の完了の案内からフォーカスを奪わない。
    expect(notice.closest("[tabindex='-1']")).toBe(document.activeElement);
  });

  it("情報の更新は、前の連携の応答を受けてから次の連携へ送る", async () => {
    const user = userEvent.setup();
    signIn(twoConnections());
    const { promise: firstHeld, resolve: releaseFirst } = Promise.withResolvers<void>();
    const claims = mockApi("/me/claims", async (body) => {
      if (body.accountsLinkId === "link_1") await firstHeld;
      return HttpResponse.json(bodyOf(claimResult()), { status: 201 });
    });
    renderRoute("/settings/connections");

    await user.click(await screen.findByRole("button", { name: "情報を更新" }));
    await expect.poll(() => claims).toEqual([{ accountsLinkId: "link_1" }]);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(claims).toEqual([{ accountsLinkId: "link_1" }]);
    releaseFirst();
    await expect
      .poll(() => claims)
      .toEqual([{ accountsLinkId: "link_1" }, { accountsLinkId: "link_2" }]);
  });

  it("分配・訂正が未完了の連携は、続きを自動で送りながら次の連携へ進み、完了したら受け取り全体の件数と増減を示す", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    signIn(twoConnections());
    let firstLinkRequests = 0;
    const claims = mockApi("/me/claims", (body) => {
      if (body.accountsLinkId === "link_2") {
        return HttpResponse.json(
          bodyOf(claimResult({ claimedCount: 0, byEvaluationCriterion: [] })),
          {
            status: 201,
          },
        );
      }
      firstLinkRequests += 1;
      // 同じキーの再送も、そのキーで受け取った件数と、これまでの増減の合計を返す。
      return HttpResponse.json(
        bodyOf(
          firstLinkRequests === 1
            ? claimResult({
                completion: "INCOMPLETE",
                byEvaluationCriterion: [
                  { ...claimResult().byEvaluationCriterion[0]!, distributionDeltaAmount: "-0.5" },
                ],
              })
            : claimResult(),
        ),
        { status: 201 },
      );
    });
    renderRoute("/settings/connections");

    await user.click(await screen.findByRole("button", { name: "情報を更新" }));

    const first = await connectionOf("accounts_user_1");
    expect(
      await within(first).findByText(
        "分配と訂正を続けています。この画面を開いている間は、自動で続けます。",
      ),
    ).toBeTruthy();
    await expect
      .poll(() => claims)
      .toEqual([{ accountsLinkId: "link_1" }, { accountsLinkId: "link_2" }]);
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(await within(first).findByText("情報を更新し、2件を受け取りました。")).toBeTruthy();
    expect(first.textContent).toContain("-1.5");
    expect(claims).toHaveLength(3);
  });

  it("情報の更新で取得に失敗した接続先は、残りの連携へ送らず、前回の情報であることを示す", async () => {
    const user = userEvent.setup();
    signIn([connectionItem(), connectionItem({ id: "link_2", accountsUserId: "accounts_user_2" })]);
    const claims = mockApi("/me/claims", () =>
      problemResponse(503, { code: "DEPENDENCY_UNAVAILABLE" }),
    );
    renderRoute("/settings/connections");

    await user.click(await screen.findByRole("button", { name: "情報を更新" }));

    const first = await connectionOf("accounts_user_1");
    expect(
      await within(first).findByText(
        "情報を更新できませんでした。表示しているのは前回取得した情報で、受け取りは行っていません。",
      ),
    ).toBeTruthy();
    expect((await connectionOf("accounts_user_2")).textContent).toContain(
      "同じ接続先から情報を取得できなかったため、この連携は更新していません。",
    );
    expect(claims).toEqual([{ accountsLinkId: "link_1" }]);
  });

  it("不正な応答（502）の連携の後は、同じ接続先の次の連携へ進む", async () => {
    const user = userEvent.setup();
    signIn([connectionItem(), connectionItem({ id: "link_2", accountsUserId: "accounts_user_2" })]);
    const claims = mockApi("/me/claims", (body) =>
      body.accountsLinkId === "link_1"
        ? problemResponse(502, { code: "DEPENDENCY_UNAVAILABLE" })
        : HttpResponse.json(bodyOf(claimResult({ claimedCount: 0, byEvaluationCriterion: [] })), {
            status: 201,
          }),
    );
    renderRoute("/settings/connections");

    await user.click(await screen.findByRole("button", { name: "情報を更新" }));

    const second = await connectionOf("accounts_user_2");
    expect(
      await within(second).findByText(
        "情報を更新しました。今回受け取った未受領のポイントはありません。",
      ),
    ).toBeTruthy();
    expect(claims).toEqual([{ accountsLinkId: "link_1" }, { accountsLinkId: "link_2" }]);
  });

  it("未受領ポイントの受け取りは、元の評価・分配待ちと残高を確認してから、確認した検証値を付けて確定する", async () => {
    const user = userEvent.setup();
    signIn();
    const previews = mockApi("/me/claims/preview", () => HttpResponse.json(bodyOf(claimPreview)));
    const claims = mockApi("/me/claims", () =>
      HttpResponse.json(bodyOf(claimResult()), { status: 201 }),
    );
    renderRoute("/settings/connections");

    await user.click(
      within(await connectionOf("accounts_user_1")).getByRole("button", {
        name: "未受領ポイントを受け取る",
      }),
    );

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    expect(within(confirmation).getByRole("heading", { name: "内容の確認" })).toBe(
      document.activeElement,
    );
    expect(await within(confirmation).findByText("分配待ち")).toBeTruthy();
    expect(confirmation.textContent).toContain("115.5");
    expect(confirmation.textContent).toContain("正1件・負1件・計2件");
    expect(confirmation.textContent).toContain("確定の後に表示します。");
    expect(confirmation.textContent).not.toContain("-1.5");
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    const notice = await screen.findByText("情報を更新し、2件を受け取りました。");
    expect(notice.closest("[tabindex='-1']")).toBe(document.activeElement);
    expect(previews).toEqual([{ accountsLinkId: "link_1" }]);
    expect(claims).toEqual([{ accountsLinkId: "link_1", validationHash: "d".repeat(64) }]);
  });

  it("手動の受け取りの分配・訂正が未完了の間は、確認を開いたまま続きを自動で送っていることを示す", async () => {
    const user = userEvent.setup();
    signIn();
    mockApi("/me/claims/preview", () => HttpResponse.json(bodyOf(claimPreview)));
    mockApi("/me/claims", () =>
      HttpResponse.json(bodyOf(claimResult({ completion: "INCOMPLETE" })), { status: 201 }),
    );
    renderRoute("/settings/connections");

    const item = await connectionOf("accounts_user_1");
    await user.click(within(item).getByRole("button", { name: "未受領ポイントを受け取る" }));
    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    await within(confirmation).findByText("分配待ち");
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    expect(
      await within(item).findByText(
        "分配と訂正を続けています。この画面を開いている間は、自動で続けます。",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("region", { name: "内容の確認" })).toBeTruthy();
  });

  it("情報の更新の間は手動の受け取りを押せず、確認を開いている連携の順番が来たら確認を閉じて確認なしで受け取る", async () => {
    const user = userEvent.setup();
    signIn([
      ...twoConnections(),
      connectionItem({ id: "link_3", accountsUserId: "accounts_user_3" }),
    ]);
    mockApi("/me/claims/preview", () => HttpResponse.json(bodyOf(claimPreview)));
    const { promise: firstHeld, resolve: releaseFirst } = Promise.withResolvers<void>();
    const claims = mockApi("/me/claims", async (body) => {
      if (body.accountsLinkId === "link_1") await firstHeld;
      return HttpResponse.json(bodyOf(claimResult()), { status: 201 });
    });
    renderRoute("/settings/connections");

    const second = await connectionOf("accounts_user_2");
    await user.click(within(second).getByRole("button", { name: "未受領ポイントを受け取る" }));
    await within(await screen.findByRole("region", { name: "内容の確認" })).findByText("分配待ち");
    await user.click(screen.getByRole("button", { name: "情報を更新" }));
    await expect.poll(() => claims).toEqual([{ accountsLinkId: "link_1" }]);

    const third = await connectionOf("accounts_user_3");
    expect(
      isDisabled(within(third).getByRole("button", { name: "未受領ポイントを受け取る" })),
    ).toBe(true);
    releaseFirst();
    const notice = await within(second).findByText("情報を更新し、2件を受け取りました。");
    expect(screen.queryByRole("region", { name: "内容の確認" })).toBeNull();
    await expect
      .poll(() => claims)
      .toEqual([
        { accountsLinkId: "link_1" },
        { accountsLinkId: "link_2" },
        { accountsLinkId: "link_3" },
      ]);
    expect(notice).toBeTruthy();
    expect(second.contains(document.activeElement)).toBe(false);
  });

  it("解除は確認してから送り、Accounts側の提供の止め方を案内する", async () => {
    const user = userEvent.setup();
    signIn();
    const unlinks: unknown[] = [];
    server.use(
      http.post("/api/auth/unlink-account", async ({ request }) => {
        unlinks.push(await request.json());
        return HttpResponse.json({ status: true });
      }),
    );
    renderRoute("/settings/connections");

    await user.click(
      within(await connectionOf("accounts_user_1")).getByRole("button", { name: "解除" }),
    );
    const dialog = await screen.findByRole("alertdialog", { name: "連携を解除しますか" });
    await user.click(within(dialog).getByRole("button", { name: "解除" }));

    const notice = await screen.findByText(/連携を解除しました。/);
    expect(notice.closest("[tabindex='-1']")).toBe(document.activeElement);
    expect(notice.textContent).toContain("AccountsでPointsへの公開の選択をすべて外してください。");
    expect(unlinks).toEqual([{ accountId: "link_1" }]);
  });

  it("使えなくなった接続先の連携は、再連携と受け取りを出さず、情報の更新もできない", async () => {
    signIn([
      connectionItem({
        id: "link_9",
        accountsOrigin: "https://withdrawn.example",
        accountsUserId: "accounts_user_9",
      }),
    ]);
    renderRoute("/settings/connections");

    const item = await connectionOf("accounts_user_9");
    expect(item.textContent).toContain(
      "この接続先は今は使えないため、再連携と受け取りはできません。",
    );
    expect(within(item).queryByRole("button", { name: "再連携" })).toBeNull();
    expect(within(item).queryByRole("button", { name: "未受領ポイントを受け取る" })).toBeNull();
    expect(within(item).getByRole("button", { name: "解除" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "情報を更新" }).hasAttribute("disabled") ||
        screen.getByRole("button", { name: "情報を更新" }).getAttribute("aria-disabled") === "true",
    ).toBe(true);
  });
});
