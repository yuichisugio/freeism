import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import type { EvaluationResult } from "../../../../shared/contracts/direct-evaluation";
import { bodyOf, mockApi } from "../../../test/support/api-responses";
import { mockManagedCriterion } from "../../../test/support/manage-support";
import { renderRoute } from "../../../test/support/render-route";

/**
 * 評価結果の一覧の1件。
 * URLで指定し、本人が決まっていない直接評価とする。
 */
const evaluation: EvaluationResult = {
  firstLedgerEntryId: "ledger_1",
  kind: "DIRECT_EVALUATION",
  evaluationMonth: "2026-11",
  evaluationAt: "2026-11-06",
  initialAmount: "10",
  currentAmount: "8",
  recipient: { type: "URL", profileUrls: ["https://github.com/octocat"] },
  recipientResolution: { result: "NO_MATCH", accountsOrigin: null, accountsUserId: null },
  recipientUserId: null,
  receiptStatus: "UNCLAIMED",
  receivedAt: null,
  memo: "レビュー",
  actorUserId: "user_1",
  requestId: "req_9",
  createdAt: "2026-11-06T00:00:00.000Z",
};

/**
 * 評価軸の管理画面の、評価結果の一覧の絞り込みと表示を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidevaluations
 * @see ./manage.tsx
 */
describe("評価結果の一覧", () => {
  it("URLの絞り込みで取得し、登録した評価と受領状態を表示する", async () => {
    mockManagedCriterion();
    const lists = mockApi("/evaluation-criteria/criterion_1/evaluations", () =>
      HttpResponse.json(bodyOf([evaluation])),
    );
    renderRoute("/criteria/criterion_1/manage?tab=evaluations&month=2026-11&actor=user_1");

    const item = (await screen.findByText("ledger_1")).closest("tr")!;
    expect(within(item).getByText("直接評価")).toBeTruthy();
    expect(within(item).getByText("https://github.com/octocat")).toBeTruthy();
    expect(within(item).getByText("該当する人が見つかりません")).toBeTruthy();
    expect(within(item).getByText("未受領")).toBeTruthy();
    expect(within(item).getByText("8")).toBeTruthy();
    expect(lists).toEqual([{ page: 1, evaluationMonth: "2026-11", actorUserId: "user_1" }]);
  });

  it("絞り込みを変えると、最初のページから取得し直す", async () => {
    const user = userEvent.setup();
    mockManagedCriterion();
    const lists = mockApi("/evaluation-criteria/criterion_1/evaluations", () =>
      HttpResponse.json(bodyOf([])),
    );
    const { router } = renderRoute("/criteria/criterion_1/manage?tab=evaluations&page=2");

    expect(await screen.findByText("評価結果はありません。")).toBeTruthy();
    await user.type(screen.getByLabelText("初回履歴ID"), "ledger_9");
    await user.click(screen.getByRole("button", { name: "絞り込む" }));

    await waitFor(() => expect(lists).toContainEqual({ page: 1, firstLedgerEntryId: "ledger_9" }));
    expect(router.state.location.search).toEqual({ tab: "evaluations", entry: "ledger_9" });
  });
});
