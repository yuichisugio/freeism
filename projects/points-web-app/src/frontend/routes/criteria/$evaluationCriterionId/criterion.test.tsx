import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import {
  bodyOf,
  mockQuery,
  problemResponse,
  spyApiCredentials,
} from "../../../test/support/api-responses";
import { mockSignedIn, server } from "../../../test/support/msw-server";
import {
  evaluationCriterionFactory,
  searchResultFactory,
} from "../../../test/support/public-factories";
import { renderRoute } from "../../../test/support/render-route";

/**
 * 評価軸のプロフィールの、設定・人物・月別設定・操作の導線と送る要求を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸のプロフィール画面
 * @see ./index.tsx
 */
describe("評価軸のプロフィール", () => {
  it("非公開の人物と代用元を隠し、月別設定と停止中の案内を表示する", async () => {
    const criterion = evaluationCriterionFactory.build({
      id: "criterion_1",
      status: "INACTIVE",
      admins: [{ hidden: true, addedAt: "2026-01-01T00:00:00.000Z" }],
      updatedBy: { hidden: true },
      monthlyEvaluationSettings: [
        {
          evaluationMonth: "2026-10",
          evaluationMode: "SUBSTITUTION",
          version: 1,
          coefficient: "0.5",
          source: { hidden: true },
        },
        { evaluationMonth: "2026-09", evaluationMode: "DIRECT", version: 1 },
      ],
    });
    mockQuery("/evaluation-criteria/criterion_1", () => HttpResponse.json(bodyOf(criterion)));
    renderRoute("/criteria/criterion_1");

    expect(await screen.findByRole("heading", { level: 1, name: "開発" })).toBeTruthy();
    expect(screen.getByText(/この評価軸は停止中です。/)).toBeTruthy();
    const people = await screen.findByRole("region", { name: "管理者と更新者" });
    expect(within(people).getAllByText("非公開のユーザー")).toHaveLength(2);
    expect(within(people).getByText("停止・再開の記録はありません。")).toBeTruthy();
    expect(within(people).queryByRole("link")).toBeNull();
    const monthly = await screen.findByRole("region", { name: "月別の評価方式" });
    const items = within(monthly).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "2026-10代用評価代用元は非公開係数：0.5",
      "2026-09直接評価",
    ]);
  });

  it("月別設定がなければその旨を案内し、URLの対象月とページで取得する", async () => {
    const criterion = evaluationCriterionFactory.build({ id: "criterion_2" });
    const bodies = mockQuery("/evaluation-criteria/criterion_2", () =>
      HttpResponse.json(bodyOf(criterion, { page: 2, hasPrevious: true })),
    );
    renderRoute("/criteria/criterion_2?month=2026-10&page=2");

    expect(await screen.findByText("月別設定がありません。")).toBeTruthy();
    expect(bodies[0]).toEqual({ page: 2, evaluationMonth: "2026-10" });
  });

  it("未ログインでは、譲渡・交換を選ぶとログインを開き、許可していない操作は理由とともに無効にする", async () => {
    const user = userEvent.setup();
    const criterion = evaluationCriterionFactory.build({
      id: "criterion_3",
      transferEnabled: false,
    });
    mockQuery("/evaluation-criteria/criterion_3", () => HttpResponse.json(bodyOf(criterion)));
    renderRoute("/criteria/criterion_3");

    const actions = await screen.findByRole("region", { name: "利用と管理" });
    const transfer = within(actions).getByRole("button", { name: "この評価軸のポイントを譲渡" });
    expect(transfer.hasAttribute("disabled")).toBe(true);
    expect(within(actions).getByText("この評価軸は譲渡を許可していません。")).toBeTruthy();
    expect(
      within(actions)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/criteria/criterion_3/exchange-rates",
      "/criteria/criterion_3/exchange-rates?direction=SOURCE",
      "/criteria/criterion_3/exchange-rates?direction=TARGET",
    ]);
    await user.click(within(actions).getByRole("button", { name: "この評価軸から交換" }));

    expect(await screen.findByRole("dialog", { name: "ログイン" })).toBeTruthy();
  });

  it("ログイン中は、詳細をCookieなしで取得し、本人の編集可否を別のCookie付きの検索で求めて管理画面への導線を出す", async () => {
    mockSignedIn({ id: "user_admin", name: "管理者" });
    const criterion = evaluationCriterionFactory.build({ id: "criterion_4" });
    mockQuery("/evaluation-criteria/criterion_4", () => HttpResponse.json(bodyOf(criterion)));
    const searchBodies = mockQuery("/search", () =>
      HttpResponse.json(bodyOf([searchResultFactory.build({ id: "criterion_4", editable: true })])),
    );
    const credentialsOf = spyApiCredentials();
    renderRoute("/criteria/criterion_4");

    const actions = await screen.findByRole("region", { name: "利用と管理" });
    expect(
      (await within(actions).findByRole("link", { name: "管理画面を開く" })).getAttribute("href"),
    ).toBe("/criteria/criterion_4/manage");
    expect(
      within(actions).getByRole("link", { name: "この評価軸から交換" }).getAttribute("href"),
    ).toBe("/settings/exchange?source=criterion_4");
    expect(searchBodies[0]).toEqual({
      types: ["EVALUATION_CRITERION"],
      ids: ["criterion_4"],
      pageSize: 5,
    });
    expect(credentialsOf("/evaluation-criteria/criterion_4")).toEqual(["omit"]);
    expect(credentialsOf("/search")).toEqual(["same-origin"]);
  });

  it("存在しない・非公開の評価軸は、見つからない画面を表示する", async () => {
    mockQuery("/evaluation-criteria/criterion_x", () =>
      problemResponse(404, { code: "RESOURCE_NOT_FOUND" }),
    );
    renderRoute("/criteria/criterion_x");

    expect(
      await screen.findByRole("heading", { level: 1, name: "ページが見つかりません" }),
    ).toBeTruthy();
  });

  it("ログインの有無が確定するまでは、譲渡・交換の操作の代わりに読み込み中を表示する", async () => {
    const { promise: sessionReleased, resolve: releaseSession } = Promise.withResolvers<void>();
    server.use(
      http.get("/api/auth/get-session", async () => {
        await sessionReleased;
        return HttpResponse.json(null);
      }),
    );
    const criterion = evaluationCriterionFactory.build({ id: "criterion_5" });
    mockQuery("/evaluation-criteria/criterion_5", () => HttpResponse.json(bodyOf(criterion)));
    renderRoute("/criteria/criterion_5");

    const actions = await screen.findByRole("region", { name: "利用と管理" });
    expect(within(actions).queryByRole("button", { name: "この評価軸から交換" })).toBeNull();
    expect(within(actions).getAllByLabelText("読み込み中")).toHaveLength(3);
    releaseSession();
    expect(await within(actions).findByRole("button", { name: "この評価軸から交換" })).toBeTruthy();
  });

  it("対象月は入力の途中では誤りを出さず、絞り込む時に形を検査して、正しい月だけをURLへ書く", async () => {
    const user = userEvent.setup();
    const criterion = evaluationCriterionFactory.build({ id: "criterion_6" });
    mockQuery("/evaluation-criteria/criterion_6", () => HttpResponse.json(bodyOf(criterion)));
    const { router } = renderRoute("/criteria/criterion_6");

    const month = await screen.findByRole("textbox", { name: "評価対象月（YYYY-MM）" });
    await user.type(month, "2026-1");
    expect(screen.queryByText("2026-11 のように、年と月を入力してください。")).toBeNull();
    await user.click(screen.getByRole("button", { name: "絞り込む" }));
    expect(await screen.findByText("2026-11 のように、年と月を入力してください。")).toBeTruthy();
    expect(router.state.location.search).toEqual({});
    await user.type(month, "0");
    await user.click(screen.getByRole("button", { name: "絞り込む" }));

    await expect.poll(() => router.state.location.search).toEqual({ month: "2026-10" });
  });

  it("月別設定のページを送る間も、前のページの内容を表示したままにする", async () => {
    const user = userEvent.setup();
    const criterion = evaluationCriterionFactory.build({ id: "criterion_7" });
    const { promise: secondPageReleased, resolve: releaseSecondPage } =
      Promise.withResolvers<void>();
    mockQuery("/evaluation-criteria/criterion_7", async (body) => {
      if (body.page === 2) await secondPageReleased;
      return HttpResponse.json(bodyOf(criterion, { page: body.page, hasNext: true }));
    });
    const { router } = renderRoute("/criteria/criterion_7");

    await user.click(await screen.findByRole("button", { name: /次のページ/ }));

    await expect.poll(() => router.state.location.search).toEqual({ page: 2 });
    expect(screen.getByRole("region", { name: "基本情報と設定" })).toBeTruthy();
    expect(screen.getByText("1ページ目")).toBeTruthy();
    expect(screen.queryByLabelText("読み込み中")).toBeNull();
    releaseSecondPage();
    expect(await screen.findByText("2ページ目")).toBeTruthy();
  });
});
