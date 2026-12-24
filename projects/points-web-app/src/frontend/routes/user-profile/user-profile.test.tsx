import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import {
  bodyOf,
  mockApi,
  problemResponse,
  spyApiCredentials,
} from "../../test/support/api-responses";
import { mockSignedIn } from "../../test/support/msw-server";
import { pointHistoryItemFactory, userProfileFactory } from "../../test/support/public-factories";
import { renderRoute } from "../../test/support/render-route";

/**
 * 利用者の公開プロフィールの、区画・履歴・非公開の表示と送る要求を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開する情報と画面の構成
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント増減履歴
 * @see ./$userId.tsx
 */
describe("利用者の公開プロフィール", () => {
  it("ログイン中も、Cookieを送らない公開の取得だけで各区画を表示し、本人には編集の画面への導線を加える", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    const profile = userProfileFactory.build({ id: "user_1" });
    mockApi("/users/user_1", () => HttpResponse.json(bodyOf(profile)));
    const credentialsOf = spyApiCredentials();
    renderRoute("/user-profile/user_1");

    expect(await screen.findByRole("heading", { level: 1, name: "山田" })).toBeTruthy();
    const points = await screen.findByRole("region", { name: "ポイント" });
    expect(within(points).getByRole("link", { name: "開発" }).getAttribute("href")).toBe(
      "/criteria/criterion_1",
    );
    expect(within(points).getByText("1,234.5")).toBeTruthy();
    const packages = await screen.findByRole("region", { name: "公式パッケージ" });
    expect(within(packages).getByRole("link", { name: "公開パッケージ" })).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "自動分配" })).getByText(
        "有効（分配する割合：10%）",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "プロフィールを編集" }).getAttribute("href")).toBe(
      "/settings",
    );
    expect(
      within(await screen.findByRole("region", { name: "連携情報" })).getByText("Freeism Accounts"),
    ).toBeTruthy();
    expect(credentialsOf("/users/user_1")).toEqual(["omit"]);
  });

  it("公開していない区画も見出しを表示し、非表示であることを案内する", async () => {
    // fisheryの`build()`は入れ子のオブジェクトを重ねるため、見せない区画は作った後に置き換える。
    const profile = {
      ...userProfileFactory.build({ id: "user_2" }),
      basicInfo: { isPublic: false },
      points: { isPublic: false },
      pointPackages: { isPublic: false },
      connections: { isPublic: false },
    };
    mockApi("/users/user_2", () => HttpResponse.json(bodyOf(profile)));
    renderRoute("/user-profile/user_2");

    expect(
      await screen.findByRole("heading", { level: 1, name: "ユーザーのプロフィール" }),
    ).toBeTruthy();
    expect(screen.queryByRole("region", { name: "自動分配" })).toBeNull();
    expect(screen.queryByRole("link", { name: "プロフィールを編集" })).toBeNull();
    for (const name of ["基本情報", "ポイント", "公式パッケージ", "連携情報"]) {
      expect(
        within(await screen.findByRole("region", { name })).getByText("この情報は非表示です。"),
      ).toBeTruthy();
    }
  });

  it("英語では、匿名のパッケージと初回登録の表示名を英語で示し、匿名のパッケージにはリンクを出さない", async () => {
    const profile = userProfileFactory.build({
      id: "user_3",
      basicInfo: { isPublic: true, name: "仮ユーザー", description: "" },
      pointPackages: {
        isPublic: true,
        autoDistributionEnabled: false,
        distributionBasis: null,
        distributionValue: null,
        effectiveAt: null,
        items: [
          { pointPackageId: null, anonymized: true, name: "匿名Aのパッケージ", weight: 1 },
          { pointPackageId: "package_9", anonymized: false, name: "匿名Bのパッケージ", weight: 2 },
        ],
      },
    });
    mockApi("/users/user_3", () => HttpResponse.json(bodyOf(profile)));
    renderRoute("/user-profile/user_3", { language: "en" });

    expect(await screen.findByRole("heading", { level: 1, name: "Provisional user" })).toBeTruthy();
    const packages = await screen.findByRole("region", { name: "Official packages" });
    const items = within(packages).getAllByRole("listitem");
    expect(items[0]!.textContent).toBe("Anonymous package A1/3 · ≈33.3333%");
    expect(within(items[0]!).queryByRole("link")).toBeNull();
    // 匿名でない要素は、匿名名に似た名前でも本人が付けた名前のまま示す。
    expect(within(items[1]!).getByRole("link", { name: "匿名Bのパッケージ" })).toBeTruthy();
  });

  it("存在しない・非公開の利用者は、見つからない画面を表示する", async () => {
    mockApi("/users/user_missing", () => problemResponse(404, { code: "RESOURCE_NOT_FOUND" }));
    renderRoute("/user-profile/user_missing");

    expect(
      await screen.findByRole("heading", { level: 1, name: "ページが見つかりません" }),
    ).toBeTruthy();
  });

  it("履歴のタブは、URLの絞り込みで公開の履歴を取得し、訂正の前後の額と元の履歴へのリンクを表示する", async () => {
    const user = userEvent.setup();
    const profile = userProfileFactory.build({ id: "user_4" });
    mockApi("/users/user_4", () => HttpResponse.json(bodyOf(profile)));
    const correction = pointHistoryItemFactory.build({
      kind: "SUBSTITUTION_EVALUATION",
      isCorrection: true,
      changes: [
        {
          evaluationCriterionId: "criterion_1",
          name: "開発",
          deltaAmount: "-50",
          firstLedgerEntryId: "ledger_first",
          previousAmount: "100",
          currentAmount: "50",
        },
      ],
    });
    const bodies = mockApi("/users/user_4/history", (body) =>
      HttpResponse.json(bodyOf(body.firstLedgerEntryId === undefined ? [correction] : [])),
    );
    const credentialsOf = spyApiCredentials();
    const { router } = renderRoute(
      "/user-profile/user_4?tab=history&kind=SUBSTITUTION_EVALUATION&criterion=criterion_1",
    );

    const panel = await screen.findByRole("tabpanel");
    expect(await within(panel).findByText("訂正前 100 → 訂正後 50")).toBeTruthy();
    expect(within(panel).getByText("-50")).toBeTruthy();
    await user.click(within(panel).getByRole("link", { name: "元の履歴を見る" }));

    expect(await screen.findByText("公開している履歴はありません。")).toBeTruthy();
    expect(router.state.location.search).toEqual({ tab: "history", entry: "ledger_first" });
    expect(bodies).toEqual([
      { page: 1, kind: "SUBSTITUTION_EVALUATION", evaluationCriterionId: "criterion_1" },
      { page: 1, firstLedgerEntryId: "ledger_first" },
    ]);
    expect(credentialsOf("/users/user_4/history")).toEqual(["omit", "omit"]);
  });

  it("履歴を公開していなければ、履歴のタブで非表示であることを案内し、履歴を取得しない", async () => {
    const profile = userProfileFactory.build({ id: "user_5", history: { isPublic: false } });
    mockApi("/users/user_5", () => HttpResponse.json(bodyOf(profile)));
    const bodies = mockApi("/users/user_5/history", () => HttpResponse.json(bodyOf([])));
    renderRoute("/user-profile/user_5?tab=history");

    const panel = await screen.findByRole("tabpanel");
    expect(within(panel).getByText("この情報は非表示です。")).toBeTruthy();
    expect(bodies).toEqual([]);
  });

  it("URLで指定した評価軸がポイント一覧にない場合は、絞り込みの値をIDとして示す", async () => {
    const profile = userProfileFactory.build({ id: "user_6" });
    mockApi("/users/user_6", () => HttpResponse.json(bodyOf(profile)));
    mockApi("/users/user_6/history", () => HttpResponse.json(bodyOf([])));
    renderRoute("/user-profile/user_6?tab=history&criterion=criterion_unknown");

    const panel = await screen.findByRole("tabpanel");
    expect((await within(panel).findByRole("button", { name: /評価軸/ })).textContent).toContain(
      "ID：criterion_unknown",
    );
  });
});
