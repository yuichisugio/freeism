import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { delay, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ExchangeCsvPreview } from "../../../shared/contracts/csv-import";
import {
  bodyOf,
  mockApi,
  problemResponse,
  sequentialResponses,
} from "../../test/support/api-responses";
import { expectFocusOn } from "../../test/support/focus";
import { mockSignedIn } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";
import { exchangePreviewFactory, ownProfileFactory } from "../../test/support/settings-factories";

/**
 * 未完了の確定要求を保存する`localStorage`のキー。
 */
const STORAGE_KEY = "freeism-incomplete-operations";

/**
 * 交換のCSVの検証の応答。
 * 2行とも同じ内容の新規行とする。
 */
const csvPreview: ExchangeCsvPreview = {
  rowCount: 2,
  rows: [2, 3].map((row) => {
    const { validationHash: _hash, ...view } = exchangePreviewFactory.build();
    return { row, ...view };
  }),
  amountTotals: [
    { evaluationCriterionId: "criterion_1", positiveTotal: "0", negativeTotal: "-4" },
    { evaluationCriterionId: "criterion_2", positiveTotal: "1.4", negativeTotal: "0" },
  ],
  duplicateGroups: [{ rows: [2, 3], totalAmount: "6" }],
  validationHash: "c".repeat(64),
};

/**
 * ログイン中の本人と、本人のプロフィールの取得を置き換える。
 */
function signIn() {
  mockSignedIn({ id: "user_1", name: "山田" });
  mockApi("/users/user_1", () => HttpResponse.json(bodyOf(ownProfileFactory.build())));
}

/**
 * CSVのファイルを作る。
 */
function csvFile(name = "exchanges.csv") {
  return new File(
    ["sourceEvaluationCriterionId,sourceAmount,targetEvaluationCriterionId,targetAmount\n"],
    name,
    {
      type: "text/csv",
    },
  );
}

/**
 * CSVの入力へ切り替える。
 */
async function openCsv(user: UserEvent) {
  await user.click(await screen.findByRole("tab", { name: "CSV" }));
}

/**
 * CSVのファイルの選択欄を返す。
 * 画面の読み込みを待ってから、ファイルを選ぶボタンが持つ選択欄を返す。
 */
async function fileInput(): Promise<HTMLInputElement> {
  await screen.findByRole("button", { name: /CSVファイルを選ぶ|ファイルを選び直す/ });
  return document.querySelector<HTMLInputElement>('input[type="file"]')!;
}

/**
 * ポイントの交換の画面の、フォームの確認と確定、CSVの検証・確定・再開を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換する機能
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvアップロード
 * @see ./exchange.tsx
 */
describe("ポイントの交換のフォーム", () => {
  it("URLの評価軸を選んだ状態で開き、上限指定の確認から確定まで、確認した検証値を付けて送る", async () => {
    const user = userEvent.setup();
    signIn();
    const previews = mockApi("/me/exchanges/preview", () =>
      HttpResponse.json(bodyOf(exchangePreviewFactory.build())),
    );
    const keys: (string | null)[] = [];
    const commits = mockApi("/me/exchanges", async (body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      await delay(20);
      const { validationHash: _hash, ...view } = exchangePreviewFactory.build();
      return HttpResponse.json(
        bodyOf({ ...view, firstLedgerEntryId: "ledger_1", createdAt: "2026-11-06T00:00:00Z" }),
        { status: 201 },
      );
    });
    renderRoute("/settings/exchange?source=criterion_1&target=criterion_9");

    expect(await screen.findByText("残高 100.5・使える額 100.5・最小単位 0.5")).toBeTruthy();
    expect(screen.getByRole("button", { name: /ID：criterion_9/ })).toBeTruthy();
    await user.type(screen.getByLabelText("消費上限"), "3");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    await within(confirmation).findByText("0.7");
    expect(within(confirmation).getByText("上限の未使用額")).toBeTruthy();
    expect(previews).toEqual([
      {
        sourceEvaluationCriterionId: "criterion_1",
        targetEvaluationCriterionId: "criterion_9",
        sourceAmount: "3",
      },
    ]);
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));
    await waitFor(() =>
      expect(
        within(confirmation)
          .getByRole("button", { name: "確定する" })
          .getAttribute("aria-disabled"),
      ).toBe("true"),
    );

    expect(await screen.findByText("交換しました。")).toBeTruthy();
    expect(commits).toEqual([{ ...previews[0], validationHash: "a".repeat(64) }]);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("交換先の欄に入力すると、交換元の欄を空にし、希望最低受取額として送る", async () => {
    const user = userEvent.setup();
    signIn();
    const previews = mockApi("/me/exchanges/preview", () =>
      HttpResponse.json(bodyOf(exchangePreviewFactory.build())),
    );
    renderRoute("/settings/exchange?source=criterion_1&target=criterion_2");

    const sourceAmount = await screen.findByLabelText<HTMLInputElement>("消費上限");
    const targetAmount = screen.getByLabelText<HTMLInputElement>("希望最低受取額");
    await user.type(sourceAmount, "3");
    await user.type(targetAmount, "1.1");
    expect(sourceAmount.value).toBe("");
    expect(targetAmount.value).toBe("1.1");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    await waitFor(() =>
      expect(previews).toEqual([
        {
          sourceEvaluationCriterionId: "criterion_1",
          targetEvaluationCriterionId: "criterion_2",
          targetAmount: "1.1",
        },
      ]),
    );
  });

  it("「すべて使う」は、交換先の欄を空にし、使える額を消費上限として送る", async () => {
    const user = userEvent.setup();
    signIn();
    const previews = mockApi("/me/exchanges/preview", () =>
      HttpResponse.json(bodyOf(exchangePreviewFactory.build())),
    );
    renderRoute("/settings/exchange?source=criterion_1&target=criterion_2");

    const targetAmount = await screen.findByLabelText<HTMLInputElement>("希望最低受取額");
    await user.type(targetAmount, "1.1");
    await user.click(screen.getByRole("button", { name: "すべて使う" }));
    expect(screen.getByLabelText<HTMLInputElement>("消費上限").value).toBe("100.5");
    expect(targetAmount.value).toBe("");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    await waitFor(() =>
      expect(previews).toEqual([
        {
          sourceEvaluationCriterionId: "criterion_1",
          targetEvaluationCriterionId: "criterion_2",
          sourceAmount: "100.5",
        },
      ]),
    );
  });

  it("交換元と交換先を入れ替えると、入れ替えた評価軸で送る", async () => {
    const user = userEvent.setup();
    signIn();
    const previews = mockApi("/me/exchanges/preview", () =>
      HttpResponse.json(bodyOf(exchangePreviewFactory.build())),
    );
    renderRoute("/settings/exchange?source=criterion_1&target=criterion_2");

    await user.type(await screen.findByLabelText("消費上限"), "3");
    await user.click(screen.getByRole("button", { name: "交換元と交換先を入れ替える" }));
    await user.click(screen.getByRole("button", { name: "確認する" }));

    await waitFor(() =>
      expect(previews).toEqual([
        {
          sourceEvaluationCriterionId: "criterion_2",
          targetEvaluationCriterionId: "criterion_1",
          sourceAmount: "3",
        },
      ]),
    );
  });

  it("交換元と同じ交換先や書式の誤った金額は、確認を送らずに誤りを示す", async () => {
    const user = userEvent.setup();
    signIn();
    const previews = mockApi("/me/exchanges/preview", () =>
      HttpResponse.json(bodyOf(exchangePreviewFactory.build())),
    );
    renderRoute("/settings/exchange?source=criterion_1&target=criterion_1");

    const amount = await screen.findByLabelText("消費上限");
    await user.type(amount, "1.23456");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    expect(
      await screen.findByText(
        "金額は半角の数字で、整数部30桁・小数部4桁までにしてください（例：12.5）。",
      ),
    ).toBeTruthy();
    await user.clear(amount);
    await user.type(amount, "3");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    expect(await screen.findByText("交換元と違う評価軸を選んでください。")).toBeTruthy();
    expect(previews).toEqual([]);
  });

  it("確認の項目の誤りは、項目の見出しと辞書の説明で示す", async () => {
    const user = userEvent.setup();
    signIn();
    mockApi("/me/exchanges/preview", () =>
      problemResponse(422, {
        code: "VALIDATION_FAILED",
        errors: [
          {
            field: "sourceAmount",
            code: "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT",
            message: "Use a multiple of the minimum unit.",
          },
        ],
      }),
    );
    renderRoute("/settings/exchange?source=criterion_1&target=criterion_2");

    await user.type(await screen.findByLabelText("消費上限"), "0.7");
    await user.click(screen.getByRole("button", { name: "確認する" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "消費上限: 評価軸の最小単位の倍数にしてください。",
    );
  });

  it("確定で確認した内容が変わっていたら、確認し直した内容を示し、新しいキーで確定し直す", async () => {
    const user = userEvent.setup();
    signIn();
    const previews = mockApi(
      "/me/exchanges/preview",
      sequentialResponses([
        () => HttpResponse.json(bodyOf(exchangePreviewFactory.build())),
        () =>
          HttpResponse.json(
            bodyOf(
              exchangePreviewFactory.build({ multiplier: "0.3", validationHash: "d".repeat(64) }),
            ),
          ),
      ]),
    );
    const keys: (string | null)[] = [];
    const commits = mockApi("/me/exchanges", (_body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      if (keys.length === 1) return problemResponse(409, { code: "CONFIRMATION_CHANGED" });
      const { validationHash: _hash, ...view } = exchangePreviewFactory.build();
      return HttpResponse.json(
        bodyOf({ ...view, firstLedgerEntryId: "ledger_1", createdAt: "2026-11-06T00:00:00Z" }),
        { status: 201 },
      );
    });
    renderRoute("/settings/exchange?source=criterion_1&target=criterion_2");

    await user.type(await screen.findByLabelText("消費上限"), "3");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    await user.click(await screen.findByRole("button", { name: "確定する" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "確認した後に内容が変わったため、最新の内容を表示しました。もう一度確かめてから確定してください。",
    );
    await screen.findByText("0.3");
    expect(previews).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "確定する" }));

    expect(await screen.findByText("交換しました。")).toBeTruthy();
    expect(commits.map((body) => body.validationHash)).toEqual(["a".repeat(64), "d".repeat(64)]);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it("確定の失敗は確認の中に示し、入力に戻ると入力を残したフォームで失敗の表示を消す", async () => {
    const user = userEvent.setup();
    signIn();
    mockApi("/me/exchanges/preview", () =>
      HttpResponse.json(bodyOf(exchangePreviewFactory.build())),
    );
    mockApi("/me/exchanges", () => problemResponse(409, { code: "INSUFFICIENT_BALANCE" }));
    renderRoute("/settings/exchange?source=criterion_1&target=criterion_2");

    await user.type(await screen.findByLabelText("消費上限"), "3");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    await within(confirmation).findByText("0.7");
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));
    expect((await within(confirmation).findByRole("alert")).textContent).toContain(
      "残高が足りません。",
    );
    await user.click(within(confirmation).getByRole("button", { name: "入力に戻る" }));

    expect(((await screen.findByLabelText("消費上限")) as HTMLInputElement).value).toBe("3");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("確認を開くと確認の見出しへ、確定が完了すると完了の案内へフォーカスを移す", async () => {
    const user = userEvent.setup();
    signIn();
    mockApi("/me/exchanges/preview", () =>
      HttpResponse.json(bodyOf(exchangePreviewFactory.build())),
    );
    mockApi("/me/exchanges", () => {
      const { validationHash: _hash, ...view } = exchangePreviewFactory.build();
      return HttpResponse.json(
        bodyOf({ ...view, firstLedgerEntryId: "ledger_1", createdAt: "2026-11-06T00:00:00Z" }),
        { status: 201 },
      );
    });
    renderRoute("/settings/exchange?source=criterion_1&target=criterion_2");

    await user.type(await screen.findByLabelText("消費上限"), "3");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    expect(document.activeElement).toBe(
      within(confirmation).getByRole("heading", { name: "内容の確認" }),
    );
    await within(confirmation).findByText("0.7");
    await user.click(within(confirmation).getByRole("button", { name: "確定する" }));

    await waitFor(() => expectFocusOn(screen.getByText("交換しました。")));
  });
});

describe("ポイントの交換のCSV", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("テンプレートは、列の一覧の見出しの1行をダウンロードさせる", async () => {
    const user = userEvent.setup();
    signIn();
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:template");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderRoute("/settings/exchange");
    await openCsv(user);

    await user.click(await screen.findByRole("button", { name: "テンプレートをダウンロード" }));

    expect(await (createObjectURL.mock.calls[0]![0] as Blob).text()).toBe(
      "sourceEvaluationCriterionId,sourceAmount,targetEvaluationCriterionId,targetAmount\n",
    );
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe("exchanges.csv");
  });

  it("行の誤りを行・列・理由でまとめて示し、選び直したファイルは全行を検証し直す", async () => {
    const user = userEvent.setup();
    signIn();
    const previews = mockApi(
      "/csv-imports/exchanges/preview",
      sequentialResponses([
        () =>
          problemResponse(422, {
            code: "VALIDATION_FAILED",
            errors: [
              { row: 3, field: "sourceAmount", code: "INVALID_AMOUNT", message: "Bad amount." },
              { row: 4, code: "SOURCE_OR_TARGET_AMOUNT_REQUIRED", message: "One amount." },
            ],
          }),
        () => HttpResponse.json(bodyOf(csvPreview)),
      ]),
    );
    renderRoute("/settings/exchange");
    await openCsv(user);

    await user.upload(await fileInput(), csvFile("first.csv"));
    const alert = await screen.findByRole("alert");
    expect(
      within(alert)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "3行目のsourceAmount: 金額は半角の数字で、整数部30桁・小数部4桁までにしてください（例：12.5）。",
      "4行目: 消費上限と希望最低受取額は、どちらか一方だけを入れてください。",
    ]);
    await user.upload(await fileInput(), csvFile("second.csv"));

    expect(
      await screen.findByText("同じ内容の行があります。意図したものか確かめてください。"),
    ).toBeTruthy();
    expect(screen.queryByText(/3行目のsourceAmount/)).toBeNull();
    expect(screen.getByText("2, 3行目（合計 6）")).toBeTruthy();
    expect(
      within(screen.getByRole("table", { name: "評価軸ごとの増減の合計" }))
        .getAllByRole("row")
        .map((row) => within(row).queryAllByRole("cell").at(-1)?.textContent),
    ).toEqual([undefined, "-4", "0"]);
    expect(previews.map((body) => (body.file as File).name)).toEqual(["first.csv", "second.csv"]);
  });

  it("確認から入力に戻ると、選んだファイルを外し、ファイルの選択を示す", async () => {
    const user = userEvent.setup();
    signIn();
    mockApi("/csv-imports/exchanges/preview", () => HttpResponse.json(bodyOf(csvPreview)));
    renderRoute("/settings/exchange");
    await openCsv(user);

    await user.upload(await fileInput(), csvFile());
    const confirmation = await screen.findByRole("region", { name: "内容の確認" });
    expect(within(confirmation).getByText("exchanges.csv・2行")).toBeTruthy();
    await user.click(within(confirmation).getByRole("button", { name: "入力に戻る" }));

    expect(screen.getByRole("button", { name: "CSVファイルを選ぶ" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "内容の確認" })).toBeNull();
  });

  it("確定がINCOMPLETEなら同じキーで自動で再送し、完了したら確定した行数を示す", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    signIn();
    mockApi("/csv-imports/exchanges/preview", () => HttpResponse.json(bodyOf(csvPreview)));
    const keys: (string | null)[] = [];
    const commits = mockApi("/csv-imports/exchanges", (_body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return sequentialCommit(keys.length);
    });
    renderRoute("/settings/exchange");
    await openCsv(user);

    await user.upload(await fileInput(), csvFile());
    const commitButton = await screen.findByRole("button", { name: "確定する" });
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "内容の確認" }));
    await user.click(commitButton);

    expect(
      await screen.findByText(
        "未完了です。2行のうち1行（2行目まで）を確定し、続きを自動で送っています。",
      ),
    ).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expectFocusOn(await screen.findByText("2行を確定しました。"));
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(commits[0]).toMatchObject({ validationHash: "c".repeat(64) });
    expect(commits[0]!.file).toBeInstanceOf(File);
  });

  it("自動の再送が通信の失敗で止まったら、確定した行と重ねて反映することを示し、同じファイルを同じキーで再送できる", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    signIn();
    mockApi("/csv-imports/exchanges/preview", () => HttpResponse.json(bodyOf(csvPreview)));
    const keys: (string | null)[] = [];
    mockApi("/csv-imports/exchanges", (_body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return keys.length === 2 ? HttpResponse.error() : sequentialCommit(keys.length);
    });
    renderRoute("/settings/exchange");
    await openCsv(user);

    await user.upload(await fileInput(), csvFile());
    await user.click(await screen.findByRole("button", { name: "確定する" }));
    await screen.findByText(/未完了です。/);
    await act(() => vi.advanceTimersByTimeAsync(3_000));

    expect(
      await screen.findByText(/2行目まで確定しました。残りの行は確定していません。/),
    ).toBeTruthy();
    expect(screen.getByText(/確定済みの行を含むファイルを新しく送ると/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "同じファイルで再送" }));

    expect(await screen.findByText("2行を確定しました。")).toBeTruthy();
    expect(keys).toEqual([keys[0], keys[0], keys[0]]);
  });

  it("確定の応答が届かなかったら、確定済みの行があり得ることを示し、同じファイルを同じキーで再送できる", async () => {
    const user = userEvent.setup();
    signIn();
    mockApi("/csv-imports/exchanges/preview", () => HttpResponse.json(bodyOf(csvPreview)));
    const keys: (string | null)[] = [];
    mockApi("/csv-imports/exchanges", (_body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return keys.length === 1 ? HttpResponse.error() : sequentialCommit(2);
    });
    renderRoute("/settings/exchange");
    await openCsv(user);

    await user.upload(await fileInput(), csvFile());
    await user.click(await screen.findByRole("button", { name: "確定する" }));

    expect(await screen.findByText(/確定済みの行を含むファイルを新しく送ると/)).toBeTruthy();
    expect(screen.queryByText(/行目まで確定しました。/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "同じファイルで再送" }));

    expect(await screen.findByText("2行を確定しました。")).toBeTruthy();
    expect(keys).toEqual([keys[0], keys[0]]);
  });

  it("途中の行で失敗したら確定した行を示し、同じファイルを同じキーで再送できる", async () => {
    const user = userEvent.setup();
    signIn();
    mockApi("/csv-imports/exchanges/preview", () => HttpResponse.json(bodyOf(csvPreview)));
    const keys: (string | null)[] = [];
    mockApi("/csv-imports/exchanges", (_body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return keys.length === 1
        ? problemResponse(409, { code: "INSUFFICIENT_BALANCE", lastCompletedRow: 2 })
        : HttpResponse.json(
            bodyOf({
              completion: "COMPLETED",
              completedRowCount: 2,
              lastCompletedRow: 3,
              results: [],
            }),
          );
    });
    renderRoute("/settings/exchange");
    await openCsv(user);

    await user.upload(await fileInput(), csvFile());
    await user.click(await screen.findByRole("button", { name: "確定する" }));
    expect(
      await screen.findByText(/2行目まで確定しました。残りの行は確定していません。/),
    ).toBeTruthy();
    const resend = screen.getByRole("button", { name: "同じファイルで再送" });
    expect(document.activeElement).toBe(resend);
    await user.click(resend);

    expect(await screen.findByText("2行を確定しました。")).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it("確定で確認した内容が変わっていたら、同じファイルを検証し直し、新しいキーで確定し直す", async () => {
    const user = userEvent.setup();
    signIn();
    const previews = mockApi(
      "/csv-imports/exchanges/preview",
      sequentialResponses([
        () => HttpResponse.json(bodyOf(csvPreview)),
        () => HttpResponse.json(bodyOf({ ...csvPreview, validationHash: "d".repeat(64) })),
      ]),
    );
    const keys: (string | null)[] = [];
    const commits = mockApi("/csv-imports/exchanges", (_body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return keys.length === 1
        ? problemResponse(409, { code: "CONFIRMATION_CHANGED" })
        : HttpResponse.json(
            bodyOf({
              completion: "COMPLETED",
              completedRowCount: 2,
              lastCompletedRow: 3,
              results: [],
            }),
          );
    });
    renderRoute("/settings/exchange");
    await openCsv(user);

    await user.upload(await fileInput(), csvFile());
    await user.click(await screen.findByRole("button", { name: "確定する" }));
    expect(
      await screen.findByText(
        "確認した後に内容が変わったため、最新の内容を表示しました。もう一度確かめてから確定してください。",
      ),
    ).toBeTruthy();
    await waitFor(() => expect(previews).toHaveLength(2));
    await user.click(await screen.findByRole("button", { name: "確定する" }));

    expect(await screen.findByText("2行を確定しました。")).toBeTruthy();
    expect(commits.map((body) => body.validationHash)).toEqual(["c".repeat(64), "d".repeat(64)]);
    expect(keys[1]).not.toBe(keys[0]);
    expect(screen.queryByText(/確認した後に内容が変わったため/)).toBeNull();
  });

  it("一部の行を確定した後に確認した内容が変わったら、確定済みの行を重ねないよう確定を止め、残りの行のファイルを求める", async () => {
    const user = userEvent.setup();
    signIn();
    const previews = mockApi("/csv-imports/exchanges/preview", () =>
      HttpResponse.json(bodyOf(csvPreview)),
    );
    mockApi("/csv-imports/exchanges", () =>
      problemResponse(409, { code: "CONFIRMATION_CHANGED", lastCompletedRow: 2 }),
    );
    renderRoute("/settings/exchange");
    await openCsv(user);

    await user.upload(await fileInput(), csvFile());
    await user.click(await screen.findByRole("button", { name: "確定する" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "2行目まで確定した後に、残りの行の確認した内容が変わったため、確定を止めました。3行目以降だけのファイルを選び直してください。",
    );
    expect(previews).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "確定する" })).toBeNull();
    expect(screen.queryByRole("button", { name: "同じファイルで再送" })).toBeNull();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("開き直した後の未完了のCSVは、選び直したファイルを検証せずに同じキーで再送し、取りやめもできる", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([
        {
          userId: "user_1",
          operationId: "importExchangesCsv",
          path: "/csv-imports/exchanges",
          idempotencyKey: "key-saved",
          createdAt: "2026-11-01T00:00:00.000Z",
          csv: { validationHash: "e".repeat(64), rowCount: 5 },
        },
      ]),
    );
    signIn();
    const previews = mockApi("/csv-imports/exchanges/preview", () =>
      HttpResponse.json(bodyOf(csvPreview)),
    );
    const keys: (string | null)[] = [];
    const commits = mockApi("/csv-imports/exchanges", (_body, request) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return HttpResponse.json(
        bodyOf({ completion: "COMPLETED", completedRowCount: 5, lastCompletedRow: 6, results: [] }),
      );
    });
    renderRoute("/settings/exchange");

    expect(await screen.findByText("未完了のCSVがあります")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "CSV" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText(/前に確定を始めたCSV（5行）が未完了です。/)).toBeTruthy();
    await user.upload(await fileInput(), csvFile());

    expect(await screen.findByText("5行を確定しました。")).toBeTruthy();
    expect(previews).toEqual([]);
    expect(keys).toEqual(["key-saved"]);
    expect(commits[0]).toMatchObject({ validationHash: "e".repeat(64) });
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("未完了のCSVを取りやめると、保存した確定要求を消す", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([
        {
          userId: "user_1",
          operationId: "importExchangesCsv",
          path: "/csv-imports/exchanges",
          idempotencyKey: "key-saved",
          createdAt: "2026-11-01T00:00:00.000Z",
          csv: { validationHash: "e".repeat(64), rowCount: 5 },
        },
      ]),
    );
    signIn();
    renderRoute("/settings/exchange");

    await user.click(await screen.findByRole("button", { name: "取りやめる" }));

    expect(screen.queryByText("未完了のCSVがあります")).toBeNull();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});

/**
 * 1回目は2行目までの`INCOMPLETE`、2回目以降は完了を返す、CSVの確定の応答。
 */
function sequentialCommit(count: number): Response {
  return HttpResponse.json(
    bodyOf(
      count === 1
        ? { completion: "INCOMPLETE", completedRowCount: 1, lastCompletedRow: 2, results: [] }
        : { completion: "COMPLETED", completedRowCount: 2, lastCompletedRow: 3, results: [] },
    ),
  );
}
