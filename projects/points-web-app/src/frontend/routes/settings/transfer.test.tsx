import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import type { TransferCsvPreview } from "../../../shared/contracts/csv-import";
import { bodyOf, mockApi, problemResponse } from "../../test/support/api-responses";
import { mockSignedIn } from "../../test/support/msw-server";
import { searchResultFactory } from "../../test/support/public-factories";
import { renderRoute } from "../../test/support/render-route";
import { ownProfileFactory, transferPreviewFactory } from "../../test/support/settings-factories";

/**
 * 未完了の確定要求を保存する`localStorage`のキー。
 */
const STORAGE_KEY = "freeism-incomplete-operations";

/**
 * 確定した譲渡の応答。
 */
const transferResult = {
  firstLedgerEntryId: "ledger_1",
  evaluationCriterionId: "criterion_1",
  amount: "10",
  balanceAfter: "90.5",
  recipientUserId: "user_2",
  createdAt: "2026-11-06T00:00:00.000Z",
};

/**
 * ログイン中の本人と、本人のプロフィールの取得を置き換える。
 */
function signIn() {
  mockSignedIn({ id: "user_1", name: "山田" });
  mockApi("/users/user_1", () => HttpResponse.json(bodyOf(ownProfileFactory.build())));
}

/**
 * ポイントの譲渡の画面の、フォームの確認と確定、宛先の検索、未完了の確定の再開、CSVの確認を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント譲渡する機能
 * @see ./transfer.tsx
 */
describe("ポイントの譲渡", () => {
  it("検索で選んだ宛先に、確認してから確定し、宛先の名前を表示できなければその旨を示す", async () => {
    const user = userEvent.setup();
    signIn();
    const searches = mockApi("/search", () =>
      HttpResponse.json(
        bodyOf([searchResultFactory.build({ type: "USER", id: "user_2", name: "佐藤" })]),
      ),
    );
    const previews = mockApi("/me/transfers/preview", () =>
      HttpResponse.json(
        bodyOf(transferPreviewFactory.build({ recipient: { userId: "user_2", name: null } })),
      ),
    );
    const commits = mockApi("/me/transfers", () =>
      HttpResponse.json(bodyOf(transferResult), { status: 201 }),
    );
    renderRoute("/settings/transfer?criterion=criterion_1");

    await user.type(await screen.findByLabelText("譲渡額"), "10");
    await user.type(screen.getByRole("searchbox", { name: "譲渡先を検索" }), "佐藤{Enter}");
    await user.click(await screen.findByRole("button", { name: "佐藤を譲渡先にする" }));
    expect((screen.getByLabelText("譲渡先のユーザーID") as HTMLInputElement).value).toBe("user_2");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    expect(await within(confirmation).findByText("名前は表示できません")).toBeTruthy();
    expect(within(confirmation).getByText("90.5")).toBeTruthy();
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    expect(await screen.findByText("譲渡しました。")).toBeTruthy();
    expect(searches[0]).toEqual({ q: "佐藤", types: ["USER"], pageSize: 5 });
    expect(previews).toEqual([
      { evaluationCriterionId: "criterion_1", amount: "10", recipientUserId: "user_2" },
    ]);
    expect(commits).toEqual([{ ...previews[0], validationHash: "b".repeat(64) }]);
  });

  it("宛先が空なら、確認を送らずに誤りを示す", async () => {
    const user = userEvent.setup();
    signIn();
    const previews = mockApi("/me/transfers/preview", () =>
      HttpResponse.json(bodyOf(transferPreviewFactory.build())),
    );
    renderRoute("/settings/transfer?criterion=criterion_1");

    await user.type(await screen.findByLabelText("譲渡額"), "10");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    expect(await screen.findByText("入力してください。")).toBeTruthy();
    expect(previews).toEqual([]);
  });

  it("自分を宛先にした確認の誤りは、項目の見出しと辞書の説明で示す", async () => {
    const user = userEvent.setup();
    signIn();
    mockApi("/me/transfers/preview", () =>
      problemResponse(422, {
        code: "VALIDATION_FAILED",
        errors: [
          { field: "recipientUserId", code: "TRANSFER_RECIPIENT_SELF", message: "Not yourself." },
        ],
      }),
    );
    renderRoute("/settings/transfer?criterion=criterion_1");

    await user.type(await screen.findByLabelText("譲渡額"), "10");
    await user.type(screen.getByLabelText("譲渡先のユーザーID"), "user_1");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "譲渡先のユーザーID: 自分には譲渡できません。ほかの利用者を指定してください。",
    );
  });

  it("開き直したとき、24時間以内の未完了の確定を同じキーで再送する", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([
        {
          userId: "user_1",
          operationId: "createTransfer",
          path: "/me/transfers",
          idempotencyKey: "key-saved",
          createdAt: new Date().toISOString(),
          body: {
            evaluationCriterionId: "criterion_1",
            amount: "10",
            recipientUserId: "user_2",
            validationHash: "b".repeat(64),
          },
        },
      ]),
    );
    signIn();
    const keys: (string | null)[] = [];
    mockApi("/me/transfers", (_body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return HttpResponse.json(bodyOf(transferResult), { status: 201 });
    });
    renderRoute("/settings/transfer");

    expect(await screen.findByText("譲渡しました。")).toBeTruthy();
    expect(keys).toEqual(["key-saved"]);
    await waitFor(() => expect(localStorage.getItem(STORAGE_KEY)).toBeNull());
  });

  it("開き直して再開した確定で確認した内容が変わっていたら、確定しなかったことを示し、保存した確定要求を消す", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([
        {
          userId: "user_1",
          operationId: "createTransfer",
          path: "/me/transfers",
          idempotencyKey: "key-saved",
          createdAt: new Date().toISOString(),
          body: {
            evaluationCriterionId: "criterion_1",
            amount: "10",
            recipientUserId: "user_2",
            validationHash: "b".repeat(64),
          },
        },
      ]),
    );
    signIn();
    mockApi("/me/transfers", () => problemResponse(409, { code: "CONFIRMATION_CHANGED" }));
    renderRoute("/settings/transfer");

    expect((await screen.findByRole("alert")).textContent).toContain(
      "確認した後に内容が変わりました。もう一度確認してください。",
    );
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("CSVの検証の結果を、行ごとの宛先・評価軸・金額・譲渡後の残高で示す", async () => {
    const user = userEvent.setup();
    signIn();
    const { validationHash: _hash, ...view } = transferPreviewFactory.build();
    const preview: TransferCsvPreview = {
      rowCount: 1,
      rows: [{ row: 2, ...view }],
      amountTotals: [
        { evaluationCriterionId: "criterion_1", positiveTotal: "0", negativeTotal: "-10" },
      ],
      duplicateGroups: [],
      validationHash: "f".repeat(64),
    };
    mockApi("/csv-imports/transfers/preview", () => HttpResponse.json(bodyOf(preview)));
    renderRoute("/settings/transfer");

    await user.click(await screen.findByRole("tab", { name: "CSV" }));
    await user.upload(
      document.querySelector<HTMLInputElement>('input[type="file"]')!,
      new File(["evaluationCriterionId,amount,recipientUserId\n"], "t.csv", { type: "text/csv" }),
    );

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    const table = within(confirmation).getByRole("table", { name: "行ごとの内容" });
    expect(
      within(table)
        .getAllByRole("row")
        .map((row) => row.textContent),
    ).toEqual([
      "行譲渡先のユーザーID表示名譲渡する評価軸譲渡額譲渡後の残高",
      "2user_2佐藤開発1090.5",
    ]);
    const totals = within(confirmation).getByRole("table", { name: "評価軸ごとの増減の合計" });
    expect(within(totals).getByRole("cell", { name: "-10" })).toBeTruthy();
  });
});
