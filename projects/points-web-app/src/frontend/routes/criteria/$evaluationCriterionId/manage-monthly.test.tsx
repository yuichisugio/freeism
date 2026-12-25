import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { MonthlyEvaluationPreview } from "../../../../shared/contracts/monthly-evaluation-setting";
import { bodyOf, mockApi, problemResponse } from "../../../test/support/api-responses";
import { mockManagedCriterion } from "../../../test/support/manage-support";
import { evaluationCriterionFactory } from "../../../test/support/public-factories";
import { renderRoute } from "../../../test/support/render-route";

/**
 * 代用元が非公開の代用評価の月と、直接評価の月を持つ評価軸の月別設定。
 */
const monthlySettings = [
  {
    evaluationMonth: "2026-10",
    evaluationMode: "SUBSTITUTION" as const,
    version: 2,
    coefficient: "0.5",
    source: { hidden: true as const },
  },
  { evaluationMonth: "2026-09", evaluationMode: "DIRECT" as const, version: 1 },
];

/**
 * 月別設定の試算の応答。
 * 2026-10を今の設定のまま再計算する1か月とする。
 */
const preview: MonthlyEvaluationPreview = {
  months: [
    {
      evaluationMonth: "2026-10",
      current: {
        evaluationMode: "SUBSTITUTION",
        sourceEvaluationCriterion: { hidden: true },
        coefficient: "0.5",
        version: 2,
      },
      proposed: {
        evaluationMode: "SUBSTITUTION",
        sourceEvaluationCriterion: { hidden: true },
        coefficient: "0.5",
      },
      summary: { recipientCount: 3, unclaimedCount: 1, positiveTotal: "4", negativeTotal: "-1" },
    },
  ],
  changes: [
    {
      evaluationMonth: "2026-10",
      recipientUserId: "user_5",
      recipient: null,
      currentAmount: "2",
      newAmount: "3",
      deltaAmount: "1",
      receiptStatus: "RECEIVED",
    },
  ],
  validationHash: "b".repeat(64),
};

/**
 * 評価軸の管理画面の、月別評価方式の一覧・試算・確定を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 * @see ./manage.tsx
 */
describe("月別の評価方式", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("今の設定から再計算を試算し、今のversionと検証値を付けてPATCHで確定し、未完了なら同じキーで再送する", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mockManagedCriterion({ monthlyEvaluationSettings: monthlySettings });
    const previews = mockApi(
      "/evaluation-criteria/criterion_1/monthly-evaluation-settings/preview",
      () => HttpResponse.json(bodyOf(preview)),
    );
    const methods: string[] = [];
    const keys: (string | null)[] = [];
    const commits = mockApi(
      "/evaluation-criteria/criterion_1/monthly-evaluation-settings",
      (_body, request) => {
        methods.push(request.method);
        keys.push(request.headers.get("Idempotency-Key"));
        return HttpResponse.json(
          bodyOf({
            settings: [],
            completion: keys.length === 1 ? "INCOMPLETE" : "COMPLETED",
            lastCompletedMonth: keys.length === 1 ? null : "2026-10",
          }),
        );
      },
    );
    renderRoute("/criteria/criterion_1/manage?tab=monthly");

    const row = (await screen.findByText("2026-10")).closest("li")!;
    expect(within(row).getByText("代用元は非公開")).toBeTruthy();
    await user.click(within(row).getByRole("button", { name: "2026-10を再計算・変更" }));
    await user.click(screen.getByRole("button", { name: "試算する" }));

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    await within(confirmation).findByText("受取先 3人（未受領 1人）・増加 4・減少 -1");
    expect(within(confirmation).getByText("+1")).toBeTruthy();
    expect(previews).toEqual([
      {
        items: [
          {
            evaluationMonth: "2026-10",
            evaluationMode: "SUBSTITUTION",
            coefficient: "0.5",
            expectedVersion: 2,
          },
        ],
      },
    ]);
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    expect(await screen.findByText("未完了です。続きの月を自動で送っています。")).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(await screen.findByText("月別の評価方式を確定しました。")).toBeTruthy();
    expect(methods).toEqual(["PATCH", "PATCH"]);
    expect(keys[1]).toBe(keys[0]);
    expect(commits[0]).toEqual({ ...previews[0], validationHash: "b".repeat(64) });
  });

  it("新しい月は、その月の設定がないことを確かめてversionなしで試算する", async () => {
    const user = userEvent.setup();
    const details = mockManagedCriterion({ monthlyEvaluationSettings: monthlySettings });
    const previews = mockApi(
      "/evaluation-criteria/criterion_1/monthly-evaluation-settings/preview",
      () => HttpResponse.json(bodyOf(preview)),
    );
    renderRoute("/criteria/criterion_1/manage?tab=monthly");

    await user.click(await screen.findByRole("button", { name: "月を追加" }));
    await user.type(screen.getByLabelText("1件目の評価対象月"), "2026-12");
    await user.click(screen.getByRole("button", { name: "試算する" }));

    await waitFor(() =>
      expect(previews).toEqual([
        {
          items: [{ evaluationMonth: "2026-12", evaluationMode: "DIRECT", expectedVersion: null }],
        },
      ]),
    );
    expect(details).toContainEqual({ page: 1, evaluationMonth: "2026-12" });
  });

  it("前の訂正が終わっていない月は、対象の月と待ってやり直すことを示す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion({ monthlyEvaluationSettings: monthlySettings });
    mockApi("/evaluation-criteria/criterion_1/monthly-evaluation-settings/preview", () =>
      problemResponse(409, {
        code: "MONTHLY_EVALUATION_IN_PROGRESS",
        evaluationMonths: ["2026-10"],
      }),
    );
    renderRoute("/criteria/criterion_1/manage?tab=monthly");

    const row = (await screen.findByText("2026-10")).closest("li")!;
    await user.click(within(row).getByRole("button", { name: "2026-10を再計算・変更" }));
    await user.click(screen.getByRole("button", { name: "試算する" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("対象の月：2026-10");
    expect(alert.textContent).toContain("前の変更による訂正が終わってから");
  });

  it("代用元の確定が終わっていない月は、代用元の管理者の確定を待つよう案内する", async () => {
    const user = userEvent.setup();
    mockManagedCriterion({ monthlyEvaluationSettings: monthlySettings });
    mockApi("/evaluation-criteria/criterion_1/monthly-evaluation-settings/preview", () =>
      problemResponse(409, {
        code: "SUBSTITUTION_SOURCE_NOT_CONFIRMED",
        evaluationMonths: ["2026-10"],
      }),
    );
    renderRoute("/criteria/criterion_1/manage?tab=monthly");

    const row = (await screen.findByText("2026-10")).closest("li")!;
    await user.click(within(row).getByRole("button", { name: "2026-10を再計算・変更" }));
    await user.click(screen.getByRole("button", { name: "試算する" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "代用元の評価軸の管理者がその月の確定を終えてから",
    );
  });
  it("一部の月を確定した後に試算の内容が変わったら、試算し直さずに止め、確定済みの月をフォームから外す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion({ monthlyEvaluationSettings: monthlySettings });
    const previews = mockApi(
      "/evaluation-criteria/criterion_1/monthly-evaluation-settings/preview",
      () => HttpResponse.json(bodyOf(preview)),
    );
    mockApi("/evaluation-criteria/criterion_1/monthly-evaluation-settings", () =>
      problemResponse(409, { code: "CONFIRMATION_CHANGED", lastCompletedMonth: "2026-09" }),
    );
    renderRoute("/criteria/criterion_1/manage?tab=monthly");

    await user.click(await screen.findByRole("button", { name: "2026-10を再計算・変更" }));
    await user.click(screen.getByRole("button", { name: "2026-09を再計算・変更" }));
    await user.click(screen.getByRole("button", { name: "試算する" }));
    await user.click(await screen.findByRole("button", { name: "確定する" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("2026-09まで確定しました。残りの月は確定していません。");
    expect(alert.textContent).toContain("確定済みの月をフォームから外しました。");
    expect(previews).toHaveLength(1);
    expect(screen.queryByRole("region", { name: "内容の確認" })).toBeNull();
    expect((screen.getByLabelText("1件目の評価対象月") as HTMLInputElement).value).toBe("2026-10");
    expect(screen.queryByLabelText("2件目の評価対象月")).toBeNull();
  });
  it("今の月別設定のページを送っても、入力中の月を残す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion({ monthlyEvaluationSettings: monthlySettings });
    mockApi("/evaluation-criteria/criterion_1", (body) =>
      HttpResponse.json(
        bodyOf(
          evaluationCriterionFactory.build({
            id: "criterion_1",
            editable: true,
            monthlyEvaluationSettings:
              body.page === 2
                ? [{ evaluationMonth: "2025-01", evaluationMode: "DIRECT", version: 1 }]
                : monthlySettings,
          }),
          body.page === 2 ? { page: 2, hasPrevious: true } : { hasNext: true },
        ),
      ),
    );
    renderRoute("/criteria/criterion_1/manage?tab=monthly");

    await user.click(await screen.findByRole("button", { name: "2026-10を再計算・変更" }));
    await user.click(screen.getByRole("button", { name: "次のページ" }));

    expect(await screen.findByText("2025-01")).toBeTruthy();
    expect((screen.getByLabelText("1件目の評価対象月") as HTMLInputElement).value).toBe("2026-10");
  });

  it("受取先ごとの増減の2ページ目を取得できなくても、1ページ目へ戻れる", async () => {
    const user = userEvent.setup();
    mockManagedCriterion({ monthlyEvaluationSettings: monthlySettings });
    mockApi("/evaluation-criteria/criterion_1/monthly-evaluation-settings/preview", (body) =>
      body.page === 2
        ? problemResponse(500, { code: "INTERNAL_ERROR" })
        : HttpResponse.json(bodyOf(preview, { hasNext: true })),
    );
    renderRoute("/criteria/criterion_1/manage?tab=monthly");

    await user.click(await screen.findByRole("button", { name: "2026-10を再計算・変更" }));
    await user.click(screen.getByRole("button", { name: "試算する" }));
    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    await user.click(await within(confirmation).findByRole("button", { name: "次のページ" }));

    expect(await within(confirmation).findByRole("alert")).toBeTruthy();
    await user.click(within(confirmation).getByRole("button", { name: "前のページ" }));
    expect(await within(confirmation).findByText("+1")).toBeTruthy();
  });
  it("月を外した後は、次の月の最初の入力欄か、追加ボタンへフォーカスを移す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion({ monthlyEvaluationSettings: monthlySettings });
    renderRoute("/criteria/criterion_1/manage?tab=monthly");

    await user.click(await screen.findByRole("button", { name: "月を追加" }));
    await user.click(screen.getByRole("button", { name: "月を追加" }));
    await user.click(screen.getByRole("button", { name: "1件目を外す" }));
    expect(document.activeElement).toBe(screen.getByLabelText("1件目の評価対象月"));
    await user.click(screen.getByRole("button", { name: "1件目を外す" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "月を追加" }));
  });
});
