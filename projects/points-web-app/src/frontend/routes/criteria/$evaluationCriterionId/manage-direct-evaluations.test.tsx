import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { DirectEvaluationPreview } from "../../../../shared/contracts/direct-evaluation";
import { bodyOf, mockApi, problemResponse } from "../../../test/support/api-responses";
import { mockManagedCriterion } from "../../../test/support/manage-support";
import { renderRoute } from "../../../test/support/render-route";

/**
 * 未完了の確定要求を保存する`localStorage`のキー。
 */
const STORAGE_KEY = "freeism-incomplete-operations";

/**
 * 直接評価の確認の応答。
 * 宛先の人物が見つからず、未受領として登録する1件とする。
 */
const preview: DirectEvaluationPreview = {
  entries: [
    {
      amount: "10",
      evaluationMonth: "2026-11",
      evaluationAt: null,
      recipientResolution: { result: "NO_MATCH", accountsOrigin: null, accountsUserId: null },
      receiptStatus: "UNCLAIMED",
    },
  ],
  validationHash: "a".repeat(64),
};

/**
 * 直接評価の登録の応答を作る。
 */
function resultOf(completion: "COMPLETED" | "INCOMPLETE") {
  return bodyOf({
    evaluationCriterionId: "criterion_1",
    entries: [
      {
        ...preview.entries[0],
        recipient: { type: "URL", profileUrls: ["https://github.com/octocat"] },
        memo: "レビュー",
        firstLedgerEntryId: "ledger_1",
      },
    ],
    completion,
  });
}

/**
 * 1件目の宛先をURLで、評価額・評価日時・メモを入力する。
 */
async function fillFirstEntry(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    await screen.findByLabelText("1件目のプロフィールのURL"),
    "https://github.com/octocat",
  );
  await user.type(screen.getByLabelText("1件目の評価額"), "10");
  await user.type(screen.getByLabelText("1件目の評価日時"), "2026-11");
  await user.type(screen.getByLabelText("1件目のメモ"), "レビュー");
}

/**
 * 1件目に続けて、2件目の宛先をURLで、評価額・評価日時を入力する。
 */
async function fillTwoEntries(user: ReturnType<typeof userEvent.setup>) {
  await fillFirstEntry(user);
  await user.click(screen.getByRole("button", { name: "評価を追加" }));
  await user.type(screen.getByLabelText("2件目のプロフィールのURL"), "https://github.com/hubot");
  await user.type(screen.getByLabelText("2件目の評価額"), "20");
  await user.type(screen.getByLabelText("2件目の評価日時"), "2026-11");
}

/**
 * フォームに2件目だけが1件目として残り、確認するとその件だけを送ることを確かめる。
 */
async function expectOnlySecondEntryLeft(
  user: ReturnType<typeof userEvent.setup>,
  previews: Record<string, unknown>[],
) {
  expect(screen.queryByLabelText("2件目のプロフィールのURL")).toBeNull();
  await user.click(screen.getByRole("button", { name: "確認する" }));
  await screen.findByRole("region", { name: "内容の確認" });
  expect(previews.at(-1)).toEqual({
    evaluationCriterionId: "criterion_1",
    entries: [
      {
        recipient: { type: "URL", profileUrls: ["https://github.com/hubot"] },
        amount: "20",
        evaluationAt: "2026-11",
      },
    ],
  });
}

/**
 * 評価軸の管理画面の、直接評価の確認と登録を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸ポイントの加算減算
 * @see ./manage.tsx
 */
describe("直接評価の登録", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("照合の結果と受領状態を確認してから登録し、INCOMPLETEなら同じキーで自動で再送する", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mockManagedCriterion();
    const previews = mockApi("/direct-evaluations/preview", () =>
      HttpResponse.json(bodyOf(preview)),
    );
    const keys: (string | null)[] = [];
    const commits = mockApi("/direct-evaluations", (_body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return HttpResponse.json(resultOf(keys.length === 1 ? "INCOMPLETE" : "COMPLETED"), {
        status: 201,
      });
    });
    renderRoute("/criteria/criterion_1/manage?tab=direct-evaluations");

    await fillFirstEntry(user);
    await user.click(screen.getByRole("button", { name: "確認する" }));

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    await within(confirmation).findByText("該当する人が見つかりません");
    expect(within(confirmation).getByText("未受領")).toBeTruthy();
    expect(previews).toEqual([
      {
        evaluationCriterionId: "criterion_1",
        entries: [
          {
            recipient: { type: "URL", profileUrls: ["https://github.com/octocat"] },
            amount: "10",
            evaluationAt: "2026-11",
            memo: "レビュー",
          },
        ],
      },
    ]);
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    expect(
      await screen.findByText("未完了です。1件を登録し、続きを自動で送っています。"),
    ).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(await screen.findByText("1件の評価を登録しました。")).toBeTruthy();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(commits[0]).toEqual({ ...previews[0], validationHash: "a".repeat(64) });
  });

  it("一部の件を登録した後に確認した内容が変わったら、確認し直さずに止め、登録済みの件をフォームから外す", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mockManagedCriterion();
    const previews = mockApi("/direct-evaluations/preview", () =>
      HttpResponse.json(bodyOf(preview)),
    );
    const commits = mockApi("/direct-evaluations", () =>
      commits.length === 1
        ? HttpResponse.json(resultOf("INCOMPLETE"), { status: 201 })
        : problemResponse(409, { code: "CONFIRMATION_CHANGED", lastCompletedEntry: 1 }),
    );
    renderRoute("/criteria/criterion_1/manage?tab=direct-evaluations");

    await fillTwoEntries(user);
    await user.click(screen.getByRole("button", { name: "確認する" }));
    await user.click(await screen.findByRole("button", { name: "確定する" }));
    await screen.findByText("未完了です。1件を登録し、続きを自動で送っています。");
    await act(() => vi.advanceTimersByTimeAsync(3_000));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("1件目まで登録しました。残りの件は登録していません。");
    expect(alert.textContent).toContain("残りの件だけをフォームに残しました。");
    expect(previews).toHaveLength(1);
    expect(commits).toHaveLength(2);
    expect(screen.queryByRole("region", { name: "内容の確認" })).toBeNull();
    await expectOnlySecondEntryLeft(user, previews);
  });

  it("確定の応答を受け取れずに送り直した確定が409になったら、確認し直さずに止め、登録済みの件をフォームから外す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    const previews = mockApi("/direct-evaluations/preview", () =>
      HttpResponse.json(bodyOf(preview)),
    );
    const keys: (string | null)[] = [];
    mockApi("/direct-evaluations", (_body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return keys.length === 1
        ? HttpResponse.error()
        : problemResponse(409, { code: "CONFIRMATION_CHANGED", lastCompletedEntry: 1 });
    });
    renderRoute("/criteria/criterion_1/manage?tab=direct-evaluations");

    await fillTwoEntries(user);
    await user.click(screen.getByRole("button", { name: "確認する" }));
    await user.click(await screen.findByRole("button", { name: "確定する" }));
    await screen.findByText("通信できませんでした。接続を確かめてからやり直してください。");
    await user.click(screen.getByRole("button", { name: "確定する" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "1件目まで登録しました。残りの件は登録していません。",
    );
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(previews).toHaveLength(1);
    await expectOnlySecondEntryLeft(user, previews);
  });

  it("2つ目以降の件の失敗は、登録済みの件をフォームから外し、残りの件の番号で項目を示す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    const previews = mockApi("/direct-evaluations/preview", () =>
      HttpResponse.json(bodyOf(preview)),
    );
    mockApi("/direct-evaluations", () =>
      problemResponse(422, {
        code: "VALIDATION_FAILED",
        errors: [{ field: "entries.1.amount", code: "AMOUNT_OUT_OF_RANGE", message: "Range." }],
        lastCompletedEntry: 1,
      }),
    );
    renderRoute("/criteria/criterion_1/manage?tab=direct-evaluations");

    await fillTwoEntries(user);
    await user.click(screen.getByRole("button", { name: "確認する" }));
    await user.click(await screen.findByRole("button", { name: "確定する" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("1件目まで登録しました。残りの件は登録していません。");
    expect(alert.textContent).toContain("1件目の評価額: ");
    expect(screen.queryByRole("region", { name: "内容の確認" })).toBeNull();
    await expectOnlySecondEntryLeft(user, previews);
  });

  it("登録済みの件がある照合の失敗では、どの件も登録していないとは示さない", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    mockApi("/direct-evaluations/preview", () => HttpResponse.json(bodyOf(preview)));
    mockApi("/direct-evaluations", () =>
      problemResponse(503, { code: "DEPENDENCY_UNAVAILABLE", lastCompletedEntry: 1 }),
    );
    renderRoute("/criteria/criterion_1/manage?tab=direct-evaluations");

    await fillTwoEntries(user);
    await user.click(screen.getByRole("button", { name: "確認する" }));
    await user.click(await screen.findByRole("button", { name: "確定する" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("1件目まで登録しました。残りの件は登録していません。");
    expect(alert.textContent).not.toContain("どの件も登録していません");
  });

  it("開き直して再開した登録が一部の件の後に止まったら、入力し直す件を示し、再開の間は確認へ進ませない", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([
        {
          userId: "user_1",
          operationId: "createDirectEvaluation",
          path: "/direct-evaluations",
          idempotencyKey: "key-saved",
          createdAt: new Date().toISOString(),
          body: { evaluationCriterionId: "criterion_1", entries: [], validationHash: "a" },
        },
      ]),
    );
    mockManagedCriterion();
    let respond: (response: Response) => void = () => {};
    mockApi("/direct-evaluations", () => new Promise<Response>((resolve) => (respond = resolve)));
    renderRoute("/criteria/criterion_1/manage?tab=direct-evaluations");

    expect(await screen.findByText("前の登録を続けています。")).toBeTruthy();
    expect(screen.getByRole("button", { name: "確認する" }).hasAttribute("disabled")).toBe(true);
    respond(problemResponse(409, { code: "CONFIRMATION_CHANGED", lastCompletedEntry: 2 }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("2件目まで登録しました。残りの件は登録していません。");
    expect(alert.textContent).toContain("3件目以降だけを入力し直して確認してください。");
    expect(screen.getByLabelText("1件目のプロフィールのURL")).toBeTruthy();
  });

  it("宛先の種類に必要な項目が空なら、確認へ進まずに示す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    const previews = mockApi("/direct-evaluations/preview", () =>
      HttpResponse.json(bodyOf(preview)),
    );
    renderRoute("/criteria/criterion_1/manage?tab=direct-evaluations");

    await user.click(
      within(await screen.findByRole("radiogroup", { name: "1件目の宛先の種類" })).getByRole(
        "radio",
        { name: "Accountsの利用者" },
      ),
    );
    await user.type(screen.getByLabelText("1件目の評価額"), "10");
    await user.type(screen.getByLabelText("1件目の評価日時"), "2026-11-31x");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    expect(
      await screen.findByText(
        "評価日時は 2026-11、2026-11-06、2026-11-06T09:00:00Z のどれかの形で入れてください。",
      ),
    ).toBeTruthy();
    await user.clear(screen.getByLabelText("1件目の評価日時"));
    await user.type(screen.getByLabelText("1件目の評価日時"), "2026-11");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    expect(await screen.findByText("入力してください。")).toBeTruthy();
    expect(previews).toEqual([]);
  });

  it("確認の件ごとの誤りを、何件目のどの項目かで示す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    mockApi("/direct-evaluations/preview", () =>
      problemResponse(422, {
        code: "VALIDATION_FAILED",
        errors: [
          { field: "entries.0.evaluationAt", code: "EVALUATION_MODE_NOT_DIRECT", message: "Mode." },
        ],
      }),
    );
    renderRoute("/criteria/criterion_1/manage?tab=direct-evaluations");

    await fillFirstEntry(user);
    await user.click(screen.getByRole("button", { name: "確認する" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "1件目の評価日時: この月は直接評価ではありません。",
    );
  });

  it("宛先の照合を終えられなかったら、どの件も登録していないことを案内する", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    mockApi("/direct-evaluations/preview", () =>
      problemResponse(503, { code: "DEPENDENCY_UNAVAILABLE" }, { "Retry-After": "30" }),
    );
    renderRoute("/criteria/criterion_1/manage?tab=direct-evaluations");

    await fillFirstEntry(user);
    await user.click(screen.getByRole("button", { name: "確認する" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("30秒");
    expect(alert.textContent).toContain(
      "宛先の照合を終えられなかったため、どの件も登録していません。",
    );
  });
  it("件を外した後は、次の件の最初の入力欄か、追加ボタンへフォーカスを移す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    renderRoute("/criteria/criterion_1/manage?tab=direct-evaluations");

    await user.click(await screen.findByRole("button", { name: "評価を追加" }));
    await user.click(screen.getByRole("button", { name: "1件目を外す" }));
    expect(document.activeElement).toBe(
      within(screen.getByRole("radiogroup", { name: "1件目の宛先の種類" })).getByRole("radio", {
        checked: true,
      }),
    );
    await user.click(screen.getByRole("button", { name: "評価を追加" }));
    await user.click(screen.getByRole("button", { name: "2件目を外す" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "評価を追加" }));
  });
});
