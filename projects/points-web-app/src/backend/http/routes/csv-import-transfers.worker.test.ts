import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { D1TransferRepository } from "../../infrastructure/db/repositories/d1-transfer-repository";
import { accountOf, registerSetting } from "../../test/support/corrections";
import {
  commitCsv,
  type CsvRowCommitData,
  csvProblemOf,
  csvTextOf,
  previewCsv,
  resendUntilCompleted,
} from "../../test/support/csv-imports";
import { insertEvaluationCriterion } from "../../test/support/evaluation-criteria";
import { signInAsNewUser } from "../../test/support/oauth-login";
import { insertPointAccount } from "../../test/support/point-ledger";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertPublicUser, insertUser } from "../../test/support/user-rows";

afterEach(() => {
  vi.restoreAllMocks();
});

const OPERATION = "transfers";

const HEADER = ["evaluationCriterionId", "amount", "recipientUserId"];

/**
 * 譲渡する本人と、譲渡する評価軸（単位1）・受取人。
 */
interface Scenario {
  browser: TestBrowser;
  senderId: string;
  criterionId: string;
  recipientId: string;
}

/**
 * ログインした送信者と、譲渡する評価軸・受取人を用意する。
 * 送信者は、指定した残高の口座を持つ。
 */
async function setUp(balance = "10"): Promise<Scenario> {
  const { browser, userId: senderId } = await signInAsNewUser();
  const criterionId = await insertEvaluationCriterion({
    name: "譲渡する軸",
    updatedByUserId: senderId,
  });
  await insertPointAccount({ userId: senderId, evaluationCriterionId: criterionId, balance });
  return { browser, senderId, criterionId, recipientId: await insertUser() };
}

/**
 * 譲渡のCSVの本文を作る。
 */
function csvOf(...rows: string[][]): string {
  return csvTextOf(HEADER, rows);
}

/**
 * 検証の`validationHash`を返す。
 */
async function validationHashOf(browser: TestBrowser, csv: string): Promise<string> {
  const response = await previewCsv(browser, OPERATION, csv);
  expect(response.status).toBe(200);
  return (await response.json<{ data: { validationHash: string } }>()).data.validationHash;
}

/**
 * 確定の応答の`data`を返す。
 */
async function commitDataOf(response: Response): Promise<CsvRowCommitData> {
  expect(response.status).toBe(200);
  return (await response.json<{ data: CsvRowCommitData }>()).data;
}

/**
 * 評価軸の履歴を、挿入の順に`種別:元取引の行番号`の形で返す。
 * 元取引の行番号は、その元取引の初回行に保存したCSVの行番号とする。
 */
async function ledgerSequenceOf(criterionId: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `SELECT entry.entry_type, origin.input_row_number FROM point_ledger_entry AS entry
    JOIN point_ledger_entry AS origin ON origin.id = entry.origin_ledger_entry_id
    WHERE entry.evaluation_criterion_id = ? ORDER BY entry.rowid`,
  )
    .bind(criterionId)
    .all<{ entry_type: string; input_row_number: number }>();
  return results.map(({ entry_type, input_row_number }) => `${entry_type}:${input_row_number}`);
}

/**
 * 送信者の譲渡の引き落としの行の、CSVの行番号を返す。
 */
async function debitRowNumbersOf(senderId: string): Promise<number[]> {
  const { results } = await env.DB.prepare(
    `SELECT input_row_number FROM point_ledger_entry
    WHERE user_id = ? AND entry_type = 'TRANSFER_DEBIT' ORDER BY input_row_number`,
  )
    .bind(senderId)
    .all<{ input_row_number: number }>();
  return results.map(({ input_row_number }) => input_row_number);
}

/**
 * 本人の確定の結果の`input_pending`を返す。
 */
async function inputPendingOf(userId: string, idempotencyKey: string): Promise<number | null> {
  return env.DB.prepare(
    "SELECT input_pending FROM idempotency_result WHERE user_id = ? AND idempotency_key = ?",
  )
    .bind(userId, idempotencyKey)
    .first<number>("input_pending");
}

/**
 * 受取人に、評価軸Xの累計評価額を持つ本人へ配る自動分配の設定を入れ、その受取人を返す。
 * 受取人を省くと、新しい本人を作る。
 */
async function withDistributionSetting(senderId: string, recipientId?: string): Promise<string> {
  const x = await insertEvaluationCriterion({ updatedByUserId: senderId });
  await insertPointAccount({
    userId: await insertUser(),
    evaluationCriterionId: x,
    evaluationTotal: "40",
  });
  const distributor = recipientId ?? (await insertUser());
  await registerSetting(senderId, distributor, [x], { percent: "50" });
  return distributor;
}

/**
 * 譲渡の確定のbatchを見張り、確定を試みた単位ごとのCSVの行番号を返す関数を作る。
 */
function watchCommitUnits(): () => number[][] {
  const commit = vi.spyOn(D1TransferRepository.prototype, "commit");
  return () =>
    commit.mock.calls.map(([{ entries }]) =>
      entries.flatMap(({ inputRowNumber }) =>
        inputRowNumber === undefined ? [] : [inputRowNumber],
      ),
    );
}

// --------------------------------------------------

/**
 * 譲渡のCSVの検証を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
describe("譲渡のCSVの検証", () => {
  it("記載順に計算し、各行にその行までを確定した後の送信者の残高を返して何も保存しない", async () => {
    const { browser, senderId, criterionId, recipientId } = await setUp();
    const named = await insertPublicUser({ name: "公開の宛先" });

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        [criterionId, "3", recipientId],
        [criterionId, "2", named],
        [criterionId, "3", recipientId],
      ),
    );

    expect(response.status).toBe(200);
    const { data } = await response.json<{ data: Record<string, unknown> }>();
    const evaluationCriterion = {
      evaluationCriterionId: criterionId,
      name: "譲渡する軸",
      minimumUnit: "1",
    };
    expect(data).toEqual({
      rowCount: 3,
      rows: [
        {
          row: 2,
          recipient: { userId: recipientId, name: null },
          evaluationCriterion,
          amount: "3",
          balanceAfter: "7",
        },
        {
          row: 3,
          recipient: { userId: named, name: "公開の宛先" },
          evaluationCriterion,
          amount: "2",
          balanceAfter: "5",
        },
        {
          row: 4,
          recipient: { userId: recipientId, name: null },
          evaluationCriterion,
          amount: "3",
          balanceAfter: "2",
        },
      ],
      amountTotals: [
        { evaluationCriterionId: criterionId, positiveTotal: "0", negativeTotal: "-8" },
      ],
      duplicateGroups: [{ rows: [2, 4], totalAmount: "6" }],
      validationHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(await debitRowNumbersOf(senderId)).toEqual([]);
  });

  it("譲渡できない行・宛先の誤り・残高の足りない行を、フォームと同じコードで全行分まとめて422で返す", async () => {
    const { browser, senderId, criterionId, recipientId } = await setUp("5");
    const disabled = await insertEvaluationCriterion({ updatedByUserId: senderId });
    await env.DB.prepare("UPDATE evaluation_criterion SET transfer_enabled = 0 WHERE id = ?")
      .bind(disabled)
      .run();

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        [disabled, "1", recipientId],
        [criterionId, "1", senderId],
        [criterionId, "4", recipientId],
        [criterionId, "2", recipientId],
      ),
    );

    expect(await csvProblemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [
        { row: 2, field: undefined, code: "TRANSFER_DISABLED" },
        { row: 3, field: "recipientUserId", code: "TRANSFER_RECIPIENT_SELF" },
        { row: 5, field: undefined, code: "INSUFFICIENT_BALANCE" },
      ],
      lastCompletedRow: undefined,
    });
  });
});

// --------------------------------------------------

/**
 * 譲渡のCSVの確定を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#行の処理順と重複
 */
describe("譲渡のCSVの確定", () => {
  it("各行の受取人の分配を終えてから次の行を確定し、完了の結果を返す", async () => {
    const { browser, senderId, criterionId, recipientId } = await setUp();
    const x = await insertEvaluationCriterion({ updatedByUserId: senderId });
    const c = await insertUser();
    await insertPointAccount({ userId: c, evaluationCriterionId: x, evaluationTotal: "40" });
    await registerSetting(senderId, recipientId, [x], { percent: "50" });
    const csv = csvOf([criterionId, "4", recipientId], [criterionId, "2", recipientId]);

    const data = await commitDataOf(
      await commitCsv(browser, OPERATION, csv, await validationHashOf(browser, csv)),
    );

    expect(data).toMatchObject({
      completion: "COMPLETED",
      completedRowCount: 2,
      lastCompletedRow: 3,
      results: [
        { row: 2, firstLedgerEntryId: expect.any(String) },
        { row: 3, firstLedgerEntryId: expect.any(String) },
      ],
    });
    expect(await ledgerSequenceOf(criterionId)).toEqual([
      "TRANSFER_DEBIT:2",
      "TRANSFER_CREDIT:2",
      "DISTRIBUTION_DEBIT:2",
      "DISTRIBUTION_CREDIT:2",
      "TRANSFER_DEBIT:3",
      "TRANSFER_CREDIT:3",
      "DISTRIBUTION_DEBIT:3",
      "DISTRIBUTION_CREDIT:3",
    ]);
    expect(await accountOf(recipientId, criterionId)).toEqual({
      balance: "3",
      evaluation_total: "0",
    });
    expect(await accountOf(c, criterionId)).toEqual({ balance: "3", evaluation_total: "0" });
  });

  it("分配を含めてD1の呼び出しの予算の手前で未完了を返し、同じキーの再送で残りの行を確定する", async () => {
    const { browser, senderId, criterionId, recipientId } = await setUp("100");
    const x = await insertEvaluationCriterion({ updatedByUserId: senderId });
    const c = await insertUser();
    await insertPointAccount({ userId: c, evaluationCriterionId: x, evaluationTotal: "40" });
    await registerSetting(senderId, recipientId, [x], { percent: "50" });
    const csv = csvOf(...Array.from({ length: 12 }, () => [criterionId, "2", recipientId]));
    const validationHash = await validationHashOf(browser, csv);
    const send = () => commitCsv(browser, OPERATION, csv, validationHash, "transfer-large-key");

    const first = await commitDataOf(await send());

    expect(first.completion).toBe("INCOMPLETE");
    expect(first.completedRowCount).toBeLessThan(12);
    expect(await inputPendingOf(senderId, "transfer-large-key")).toBe(1);
    const last = (await resendUntilCompleted(send, first)).at(-1)!;
    expect(last).toMatchObject({
      completion: "COMPLETED",
      completedRowCount: 12,
      lastCompletedRow: 13,
    });
    expect(last.results.slice(0, first.completedRowCount)).toEqual(first.results);
    expect(await debitRowNumbersOf(senderId)).toEqual(
      Array.from({ length: 12 }, (_, index) => index + 2),
    );
    expect(await accountOf(c, criterionId)).toEqual({ balance: "12", evaluation_total: "0" });
    const { results: followUps } = await env.DB.prepare("SELECT * FROM ledger_follow_up").all();
    expect(followUps).toEqual([]);
  });

  it("自動分配の設定のない受取人の行は100行までを1単位にまとめ、続きを登録せずに1要求で確定する", async () => {
    const { browser, senderId, criterionId, recipientId } = await setUp("300");
    const commit = watchCommitUnits();
    const csv = csvOf(...Array.from({ length: 250 }, () => [criterionId, "1", recipientId]));
    const validationHash = await validationHashOf(browser, csv);

    const data = await commitDataOf(await commitCsv(browser, OPERATION, csv, validationHash));

    expect(data).toMatchObject({
      completion: "COMPLETED",
      completedRowCount: 250,
      lastCompletedRow: 251,
    });
    expect(commit().map((rows) => rows.length)).toEqual([100, 100, 50]);
    expect(await debitRowNumbersOf(senderId)).toHaveLength(250);
    expect(await accountOf(recipientId, criterionId)).toEqual({
      balance: "250",
      evaluation_total: "0",
    });
    const { results: followUps } = await env.DB.prepare("SELECT * FROM ledger_follow_up").all();
    expect(followUps).toEqual([]);
  });

  it("自動分配の設定のある受取人の行で単位を閉じ、その行の分配を終えてから次の単位を確定する", async () => {
    const { browser, senderId, criterionId, recipientId } = await setUp();
    const distributor = await withDistributionSetting(senderId);
    const commit = watchCommitUnits();
    const csv = csvOf(
      [criterionId, "1", recipientId],
      [criterionId, "1", recipientId],
      [criterionId, "4", distributor],
      [criterionId, "1", recipientId],
      [criterionId, "1", recipientId],
    );

    const data = await commitDataOf(
      await commitCsv(browser, OPERATION, csv, await validationHashOf(browser, csv)),
    );

    expect(data).toMatchObject({ completion: "COMPLETED", completedRowCount: 5 });
    expect(commit()).toEqual([
      [2, 3, 4],
      [5, 6],
    ]);
    expect(await ledgerSequenceOf(criterionId)).toEqual([
      "TRANSFER_DEBIT:2",
      "TRANSFER_CREDIT:2",
      "TRANSFER_DEBIT:3",
      "TRANSFER_CREDIT:3",
      "TRANSFER_DEBIT:4",
      "TRANSFER_CREDIT:4",
      "DISTRIBUTION_DEBIT:4",
      "DISTRIBUTION_CREDIT:4",
      "TRANSFER_DEBIT:5",
      "TRANSFER_CREDIT:5",
      "TRANSFER_DEBIT:6",
      "TRANSFER_CREDIT:6",
    ]);
  });

  it("確認の後に受取人が自動分配の設定を有効にしても確認値は変わらず、その行で単位を閉じて分配する", async () => {
    const { browser, senderId, criterionId, recipientId } = await setUp();
    const later = await insertUser();
    const csv = csvOf(
      [criterionId, "1", recipientId],
      [criterionId, "4", later],
      [criterionId, "1", recipientId],
    );
    const validationHash = await validationHashOf(browser, csv);
    await withDistributionSetting(senderId, later);
    const commit = watchCommitUnits();

    const data = await commitDataOf(await commitCsv(browser, OPERATION, csv, validationHash));

    expect(data).toMatchObject({ completion: "COMPLETED", completedRowCount: 3 });
    expect(commit()).toEqual([[2, 3], [4]]);
    expect(await ledgerSequenceOf(criterionId)).toContain("DISTRIBUTION_CREDIT:3");
  });

  it("確定のbatchの直前に受取人が自動分配の設定を有効にしたら、その単位を取り消し、読み直してその行で単位を閉じる", async () => {
    const { browser, senderId, criterionId, recipientId } = await setUp();
    const later = await insertUser();
    const csv = csvOf(
      [criterionId, "1", recipientId],
      [criterionId, "4", later],
      [criterionId, "1", recipientId],
    );
    const validationHash = await validationHashOf(browser, csv);
    const commit = vi.spyOn(D1TransferRepository.prototype, "commit");
    // 確定の直前の読み直しの直後に、受取人が設定を有効にする。
    vi.spyOn(D1TransferRepository.prototype, "readUnitStateForRows").mockImplementationOnce(
      async function (this: D1TransferRepository, ...args) {
        // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
        const state = await this.readUnitStateForRows(...args);
        await withDistributionSetting(senderId, later);
        return state;
      },
    );

    const data = await commitDataOf(await commitCsv(browser, OPERATION, csv, validationHash));

    expect(data).toMatchObject({ completion: "COMPLETED", completedRowCount: 3 });
    expect(commit.mock.calls.map(([{ entries }]) => entries.length / 2)).toEqual([3, 2, 1]);
    expect(await ledgerSequenceOf(criterionId)).toEqual([
      "TRANSFER_DEBIT:2",
      "TRANSFER_CREDIT:2",
      "TRANSFER_DEBIT:3",
      "TRANSFER_CREDIT:3",
      "DISTRIBUTION_DEBIT:3",
      "DISTRIBUTION_CREDIT:3",
      "TRANSFER_DEBIT:4",
      "TRANSFER_CREDIT:4",
    ]);
  });

  it("単位の途中の行が業務の条件で失敗したら、その単位を確定せず、前の単位の最後の行を lastCompletedRow で返し、再送で続きを確定する", async () => {
    const { browser, senderId, criterionId, recipientId } = await setUp();
    const distributor = await withDistributionSetting(senderId);
    const other = await insertUser();
    const csv = csvOf(
      [criterionId, "1", recipientId],
      [criterionId, "2", distributor],
      [criterionId, "1", recipientId],
      [criterionId, "1", other],
      [criterionId, "1", recipientId],
    );
    const validationHash = await validationHashOf(browser, csv);
    const send = () => commitCsv(browser, OPERATION, csv, validationHash, "failing-key");
    const setOtherStatus = (status: string) =>
      env.DB.prepare("UPDATE user SET points_status = ? WHERE id = ?").bind(status, other).run();
    // 1つ目の単位を確定した直後に、2つ目の単位の2行目の宛先を退会させる。
    vi.spyOn(D1TransferRepository.prototype, "commit").mockImplementationOnce(async function (
      this: D1TransferRepository,
      ...args
    ) {
      // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
      const outcome = await this.commit(...args);
      await setOtherStatus("CLOSED");
      return outcome;
    });

    const failed = await send();

    expect(await csvProblemOf(failed)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [{ row: 5, field: "recipientUserId", code: "TRANSFER_RECIPIENT_UNAVAILABLE" }],
      lastCompletedRow: 3,
    });
    expect(await debitRowNumbersOf(senderId)).toEqual([2, 3]);
    expect(await inputPendingOf(senderId, "failing-key")).toBe(1);

    await setOtherStatus("ACTIVE");
    const resent = await commitDataOf(await send());

    expect(resent).toMatchObject({
      completion: "COMPLETED",
      completedRowCount: 5,
      lastCompletedRow: 6,
    });
    expect(await debitRowNumbersOf(senderId)).toEqual([2, 3, 4, 5, 6]);
    expect(await inputPendingOf(senderId, "failing-key")).toBe(0);
  });

  it("確定の前に宛先が退会したら、その行の誤りで全行を反映しない", async () => {
    const { browser, senderId, criterionId, recipientId } = await setUp();
    const other = await insertUser();
    const csv = csvOf([criterionId, "1", other], [criterionId, "1", recipientId]);
    const validationHash = await validationHashOf(browser, csv);
    await env.DB.prepare("UPDATE user SET points_status = 'CLOSED' WHERE id = ?")
      .bind(recipientId)
      .run();

    const response = await commitCsv(browser, OPERATION, csv, validationHash);

    expect(await csvProblemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [{ row: 3, field: "recipientUserId", code: "TRANSFER_RECIPIENT_UNAVAILABLE" }],
      lastCompletedRow: undefined,
    });
    expect(await debitRowNumbersOf(senderId)).toEqual([]);
  });
});
