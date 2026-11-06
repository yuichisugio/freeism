import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { D1_CALL_LIMIT_PER_WORKER_INVOCATION } from "../../domain/distribution/distribution-limits";
import { CountingD1Database } from "../../infrastructure/db/counting-d1-database";
import { D1ExchangeRepository } from "../../infrastructure/db/repositories/d1-exchange-repository";
import {
  captureAuditLogs,
  commitCsv,
  type CsvRowCommitData,
  csvProblemOf,
  csvTextOf,
  previewCsv,
  resendUntilCompleted,
} from "../../test/support/csv-imports";
import { insertEvaluationCriterion } from "../../test/support/evaluation-criteria";
import { insertExchangeRate } from "../../test/support/exchange-rates";
import { signInAsNewUser } from "../../test/support/oauth-login";
import { insertPointAccount } from "../../test/support/point-ledger";
import type { TestBrowser } from "../../test/support/test-browser";

afterEach(() => {
  vi.restoreAllMocks();
});

const OPERATION = "exchanges";

const HEADER = [
  "sourceEvaluationCriterionId",
  "sourceAmount",
  "targetEvaluationCriterionId",
  "targetAmount",
];

/**
 * 交換する本人と、評価軸A・B（単位1）・C（単位0.1）、倍率A→B 1・B→C 0.5・A→C 2。
 * 本人は、Aに指定した残高の口座を持つ。
 */
interface Scenario {
  browser: TestBrowser;
  userId: string;
  a: string;
  b: string;
  c: string;
}

/**
 * ログインした本人と、交換の評価軸と倍率を用意する。
 */
async function setUp(balance = "10"): Promise<Scenario> {
  const { browser, userId } = await signInAsNewUser();
  const a = await insertEvaluationCriterion({ name: "A", updatedByUserId: userId });
  const b = await insertEvaluationCriterion({ name: "B", updatedByUserId: userId });
  const c = await insertEvaluationCriterion({
    name: "C",
    updatedByUserId: userId,
    minimumUnits: ["0.1"],
  });
  await insertExchangeRate(a, b, { multiplier: "1" });
  await insertExchangeRate(b, c, { multiplier: "0.5" });
  await insertExchangeRate(a, c, { multiplier: "2" });
  await insertPointAccount({ userId, evaluationCriterionId: a, balance });
  return { browser, userId, a, b, c };
}

/**
 * 交換のCSVの本文を作る。
 */
function csvOf(...rows: string[][]): string {
  return csvTextOf(HEADER, rows);
}

/**
 * 交換元の上限を指定した1行を作る。
 */
function bySource(source: string, amount: string, target: string): string[] {
  return [source, amount, target, ""];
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
 * 本人の交換の引き落としの行を、CSVの行番号の順に返す。
 */
async function debitRowsOf(userId: string) {
  const { results } = await env.DB.prepare(
    `SELECT id, input_row_number, idempotency_key FROM point_ledger_entry
    WHERE user_id = ? AND entry_type = 'EXCHANGE_DEBIT' ORDER BY input_row_number`,
  )
    .bind(userId)
    .all<{ id: string; input_row_number: number; idempotency_key: string }>();
  return results;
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
 * 交換の確定のbatchを見張り、確定を試みた単位ごとのCSVの行番号を返す関数を作る。
 */
function watchCommitUnits(): () => number[][] {
  const commit = vi.spyOn(D1ExchangeRepository.prototype, "commit");
  return () =>
    commit.mock.calls.map(([{ entries }]) =>
      entries.flatMap(({ inputRowNumber }) =>
        inputRowNumber === undefined ? [] : [inputRowNumber],
      ),
    );
}

/**
 * 最初の単位を確定した直後に、要求のD1の呼び出しの予算を使い切ったことにする。
 */
function exhaustBudgetAfterFirstCommit(): void {
  vi.spyOn(D1ExchangeRepository.prototype, "commit").mockImplementationOnce(async function (
    this: D1ExchangeRepository,
    ...args
  ) {
    // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
    const outcome = await this.commit(...args);
    vi.spyOn(CountingD1Database.prototype, "callCount", "get").mockReturnValue(
      D1_CALL_LIMIT_PER_WORKER_INVOCATION,
    );
    return outcome;
  });
}

/**
 * 本人の口座の残高を、評価軸の名前で返す。
 */
async function balancesOf({ userId, a, b, c }: Scenario) {
  const { results } = await env.DB.prepare(
    "SELECT evaluation_criterion_id AS id, balance FROM point_account WHERE user_id = ?",
  )
    .bind(userId)
    .all<{ id: string; balance: string }>();
  const nameOf = new Map([
    [a, "a"],
    [b, "b"],
    [c, "c"],
  ]);
  return Object.fromEntries(results.map(({ id, balance }) => [nameOf.get(id), balance]));
}

// --------------------------------------------------

/**
 * 交換のCSVの検証を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
describe("交換のCSVの検証", () => {
  it("記載順に計算し、先の行で受け取ったポイントを後の行で使い、交換後の残高・合計・検証値を返して何も保存しない", async () => {
    const scenario = await setUp();
    const { browser, userId, a, b, c } = scenario;

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(bySource(a, "3", b), bySource(b, "3", c)),
    );

    expect(response.status).toBe(200);
    const { data } = await response.json<{ data: Record<string, unknown> }>();
    expect(data).toEqual({
      rowCount: 2,
      rows: [
        {
          row: 2,
          source: { evaluationCriterionId: a, name: "A", minimumUnit: "1", balanceAfter: "7" },
          target: { evaluationCriterionId: b, name: "B", minimumUnit: "1", balanceAfter: "3" },
          sourceAmount: "3",
          consumedAmount: "3",
          receivedAmount: "3",
          multiplier: "1",
          unusedSourceAmount: "0",
        },
        {
          row: 3,
          source: { evaluationCriterionId: b, name: "B", minimumUnit: "1", balanceAfter: "0" },
          target: { evaluationCriterionId: c, name: "C", minimumUnit: "0.1", balanceAfter: "1.5" },
          sourceAmount: "3",
          consumedAmount: "3",
          receivedAmount: "1.5",
          multiplier: "0.5",
          unusedSourceAmount: "0",
        },
      ],
      amountTotals: [
        { evaluationCriterionId: a, positiveTotal: "0", negativeTotal: "-3" },
        { evaluationCriterionId: b, positiveTotal: "3", negativeTotal: "-3" },
        { evaluationCriterionId: c, positiveTotal: "1.5", negativeTotal: "0" },
      ],
      duplicateGroups: [],
      validationHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(await debitRowsOf(userId)).toEqual([]);
    expect(await balancesOf(scenario)).toEqual({ a: "10" });
  });

  it("同じ内容の行を、行番号と入力額の合計の組で返す", async () => {
    const { browser, a, b, c } = await setUp();

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(bySource(a, "2", b), bySource(a, "1", c), bySource(a, "2", b)),
    );

    const { data } = await response.json<{ data: { duplicateGroups: unknown } }>();
    expect(data.duplicateGroups).toEqual([{ rows: [2, 4], totalAmount: "4" }]);
  });

  it("交換できない行と残高の足りない行を、フォームと同じコードで全行分まとめて422で返す", async () => {
    const { browser, a, b, c } = await setUp("5");
    await env.DB.prepare("UPDATE evaluation_criterion SET exchange_enabled = 0 WHERE id = ?")
      .bind(c)
      .run();

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(bySource(a, "1", c), bySource(a, "4", b), bySource(a, "2", b), [a, "", b, "0.5"]),
    );

    expect(await csvProblemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [
        { row: 2, field: undefined, code: "EXCHANGE_DISABLED" },
        { row: 4, field: undefined, code: "INSUFFICIENT_BALANCE" },
        { row: 5, field: "targetAmount", code: "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT" },
      ],
      lastCompletedRow: undefined,
    });
  });

  it("同じ軸の交換と、金額の両方の指定を、列の値の誤りとして業務の検証の前に返す", async () => {
    const { browser, a, b } = await setUp();

    const response = await previewCsv(browser, OPERATION, csvOf([a, "1", a, ""], [a, "1", b, "1"]));

    expect(await csvProblemOf(response)).toMatchObject({
      status: 422,
      errors: [
        {
          row: 2,
          field: "targetEvaluationCriterionId",
          code: "EXCHANGE_SAME_EVALUATION_CRITERION",
        },
        { row: 3, field: undefined, code: "SOURCE_OR_TARGET_AMOUNT_REQUIRED" },
      ],
    });
  });
});

// --------------------------------------------------

/**
 * 交換のCSVの確定を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
describe("交換のCSVの確定", () => {
  it("行順に確定し、各行の入力にキーと行番号を保存して、完了の結果を返す", async () => {
    const scenario = await setUp();
    const { browser, userId, a, b, c } = scenario;
    const csv = csvOf(bySource(a, "3", b), bySource(b, "3", c));
    const audits = captureAuditLogs();

    const response = await commitCsv(
      browser,
      OPERATION,
      csv,
      await validationHashOf(browser, csv),
      "exchange-key",
    );

    const data = await commitDataOf(response);
    const debits = await debitRowsOf(userId);
    expect(data).toEqual({
      completion: "COMPLETED",
      completedRowCount: 2,
      lastCompletedRow: 3,
      results: debits.map(({ id, input_row_number }) => ({
        row: input_row_number,
        firstLedgerEntryId: id,
      })),
    });
    expect(
      debits.map(({ input_row_number, idempotency_key }) => [input_row_number, idempotency_key]),
    ).toEqual([
      [2, "exchange-key"],
      [3, "exchange-key"],
    ]);
    expect(await balancesOf(scenario)).toEqual({ a: "7", b: "0", c: "1.5" });
    expect(audits()).toEqual([
      expect.objectContaining({
        operation: "importExchangesCsv",
        outcome: "SUCCESS",
        affectedCount: 2,
      }),
    ]);
  });

  it("完了後の同じキーの再送は、保存した結果を返し、成功の監査を重ねない", async () => {
    const { browser, a, b } = await setUp();
    const csv = csvOf(bySource(a, "1", b));
    const validationHash = await validationHashOf(browser, csv);
    const send = () => commitCsv(browser, OPERATION, csv, validationHash, "resent-key");
    const first = await commitDataOf(await send());
    const audits = captureAuditLogs();

    const resent = await commitDataOf(await send());

    expect(resent).toEqual(first);
    expect(audits()).toEqual([]);
  });

  it("確定の前に残高が足りなくなった行があれば、最初の行のコードで全行を反映しない", async () => {
    const scenario = await setUp();
    const { browser, userId, a, b } = scenario;
    const csv = csvOf(bySource(a, "3", b), bySource(a, "3", b));
    const validationHash = await validationHashOf(browser, csv);
    await env.DB.prepare("UPDATE point_account SET balance = '4' WHERE user_id = ?")
      .bind(userId)
      .run();

    const response = await commitCsv(browser, OPERATION, csv, validationHash);

    expect(await csvProblemOf(response)).toEqual({
      status: 409,
      code: "INSUFFICIENT_BALANCE",
      errors: [{ row: 3, field: undefined, code: "INSUFFICIENT_BALANCE" }],
      lastCompletedRow: undefined,
    });
    expect(await debitRowsOf(userId)).toEqual([]);
  });

  it("確認した倍率が変わっていれば、409 CONFIRMATION_CHANGED で何も確定しない", async () => {
    const { browser, userId, a, b } = await setUp();
    const csv = csvOf(bySource(a, "3", b));
    const validationHash = await validationHashOf(browser, csv);
    await env.DB.prepare(
      "UPDATE exchange_rate SET multiplier = '2', version = version + 1 WHERE source_evaluation_criterion_id = ?",
    )
      .bind(a)
      .run();

    const response = await commitCsv(browser, OPERATION, csv, validationHash);

    expect(await csvProblemOf(response)).toMatchObject({
      status: 409,
      code: "CONFIRMATION_CHANGED",
    });
    expect(await debitRowsOf(userId)).toEqual([]);
  });

  it("同じキーで違うファイルを送った確定と、結果の期限が切れた後の同じキーの確定を、409で拒否する", async () => {
    const { browser, userId, a, b } = await setUp();
    const csv = csvOf(bySource(a, "1", b));
    const validationHash = await validationHashOf(browser, csv);
    await commitDataOf(await commitCsv(browser, OPERATION, csv, validationHash, "reused-key"));
    const otherCsv = csvOf(bySource(a, "2", b));

    const otherFile = await commitCsv(
      browser,
      OPERATION,
      otherCsv,
      await validationHashOf(browser, otherCsv),
      "reused-key",
    );
    await env.DB.prepare(
      "UPDATE idempotency_result SET expires_at = 1 WHERE user_id = ? AND idempotency_key = ?",
    )
      .bind(userId, "reused-key")
      .run();
    const expired = await commitCsv(browser, OPERATION, csv, validationHash, "reused-key");

    expect(await csvProblemOf(otherFile)).toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_KEY_REUSED",
    });
    expect(await csvProblemOf(expired)).toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_KEY_REUSED",
    });
    expect(await debitRowsOf(userId)).toHaveLength(1);
  });

  it("分配を始めないため100行までを1単位にまとめ、300行を3回の確定で1要求に収め、先の行で受け取ったポイントを後の単位の行でも記載順に使う", async () => {
    const scenario = await setUp("151");
    const { browser, a, b, c } = scenario;
    const commit = watchCommitUnits();
    // A→Bで受け取ったBを次の行のB→Cで使い切る組を、単位の境目（101行目と102行目の間）をまたぐように並べる。
    const csv = csvOf(
      bySource(a, "1", c),
      ...Array.from({ length: 149 }, () => [bySource(a, "1", b), bySource(b, "1", c)]).flat(),
      bySource(a, "1", b),
    );
    const validationHash = await validationHashOf(browser, csv);
    const send = () => commitCsv(browser, OPERATION, csv, validationHash, "batched-key");

    const responses = await resendUntilCompleted(send, await commitDataOf(await send()));

    expect(responses).toHaveLength(1);
    expect(responses[0]).toMatchObject({
      completion: "COMPLETED",
      completedRowCount: 300,
      lastCompletedRow: 301,
    });
    expect(commit().map((rows) => rows.length)).toEqual([100, 100, 100]);
    expect(await balancesOf(scenario)).toEqual({ a: "0", b: "1", c: "76.5" });
  });

  it("D1の呼び出しの予算の手前で未完了を返し、再送では確定済みの行を計算し直さずに残りの行を確定する", async () => {
    const scenario = await setUp("200");
    const { browser, userId, a, b, c } = scenario;
    // 先頭の5行だけがA→Cの倍率を使う。
    const csv = csvOf(
      ...Array.from({ length: 5 }, () => bySource(a, "1", c)),
      ...Array.from({ length: 145 }, () => bySource(a, "1", b)),
    );
    const validationHash = await validationHashOf(browser, csv);
    const send = () => commitCsv(browser, OPERATION, csv, validationHash, "large-key");
    exhaustBudgetAfterFirstCommit();

    const first = await commitDataOf(await send());
    vi.restoreAllMocks();

    expect(first).toMatchObject({
      completion: "INCOMPLETE",
      completedRowCount: 100,
      lastCompletedRow: 101,
    });
    expect(await inputPendingOf(userId, "large-key")).toBe(1);
    // 確定済みの行の倍率を変えても、再送は確定済みの行を計算し直さない。
    await env.DB.prepare(
      "UPDATE exchange_rate SET multiplier = '3', version = version + 1 WHERE target_evaluation_criterion_id = ?",
    )
      .bind(c)
      .run();
    const responses = await resendUntilCompleted(send, first);
    const last = responses.at(-1)!;

    expect(last).toMatchObject({
      completion: "COMPLETED",
      completedRowCount: 150,
      lastCompletedRow: 151,
    });
    expect(last.results.slice(0, first.completedRowCount)).toEqual(first.results);
    expect(await inputPendingOf(userId, "large-key")).toBe(0);
    expect((await debitRowsOf(userId)).map(({ input_row_number }) => input_row_number)).toEqual(
      Array.from({ length: 150 }, (_, index) => index + 2),
    );
    expect(await balancesOf(scenario)).toEqual({ a: "50", b: "145", c: "10" });
  });

  it("単位の途中の行が業務の条件で失敗したら、その単位を確定せず、前の単位の最後の行を lastCompletedRow で返し、再送で続きを確定する", async () => {
    const { browser, userId, a, b, c } = await setUp("200");
    const csv = csvOf(
      ...Array.from({ length: 100 }, () => bySource(a, "1", b)),
      bySource(a, "1", b),
      bySource(a, "1", c),
      bySource(a, "1", b),
    );
    const validationHash = await validationHashOf(browser, csv);
    const send = () => commitCsv(browser, OPERATION, csv, validationHash, "failing-key");
    const setExchangeEnabled = (enabled: boolean) =>
      env.DB.prepare(
        "UPDATE evaluation_criterion SET exchange_enabled = ?, version = version + 1 WHERE id = ?",
      )
        .bind(enabled ? 1 : 0, c)
        .run();
    // 1つ目の単位を確定した直後に、2つ目の単位の2行目の交換先を交換できなくする。
    vi.spyOn(D1ExchangeRepository.prototype, "commit").mockImplementationOnce(async function (
      this: D1ExchangeRepository,
      ...args
    ) {
      // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
      const outcome = await this.commit(...args);
      await setExchangeEnabled(false);
      return outcome;
    });

    const failed = await send();

    expect(await csvProblemOf(failed)).toEqual({
      status: 409,
      code: "EXCHANGE_DISABLED",
      errors: [{ row: 103, field: undefined, code: "EXCHANGE_DISABLED" }],
      lastCompletedRow: 101,
    });
    expect(await debitRowsOf(userId)).toHaveLength(100);

    await setExchangeEnabled(true);
    const resent = await commitDataOf(await send());

    expect(resent).toMatchObject({
      completion: "COMPLETED",
      completedRowCount: 103,
      lastCompletedRow: 104,
    });
    expect((await debitRowsOf(userId)).map(({ input_row_number }) => input_row_number)).toEqual(
      Array.from({ length: 103 }, (_, index) => index + 2),
    );
  });

  it("2つ目以降の単位の想定外の失敗は、確定済みの単位までを未完了で返し、再送で残りを確定する", async () => {
    const { browser, userId, a, b } = await setUp("200");
    const csv = csvOf(...Array.from({ length: 101 }, () => bySource(a, "1", b)));
    const validationHash = await validationHashOf(browser, csv);
    const send = () => commitCsv(browser, OPERATION, csv, validationHash, "broken-key");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await env.DB.prepare(
      `CREATE TRIGGER fail_second_exchange BEFORE INSERT ON point_ledger_entry
      WHEN NEW.entry_type = 'EXCHANGE_DEBIT' AND NEW.input_row_number = 102
      BEGIN SELECT RAISE(ABORT, 'injected failure'); END`,
    ).run();

    const first = await commitDataOf(await send());
    await env.DB.prepare("DROP TRIGGER fail_second_exchange").run();

    expect(first).toMatchObject({
      completion: "INCOMPLETE",
      completedRowCount: 100,
      lastCompletedRow: 101,
    });
    expect(errors.mock.calls.flat()).toContainEqual(
      expect.objectContaining({ event: "CSV_ROW_UNIT_FAILED", code: "INTERNAL_ERROR" }),
    );
    const resent = await commitDataOf(await send());
    expect(resent).toMatchObject({ completion: "COMPLETED", completedRowCount: 101 });
    expect(await debitRowsOf(userId)).toHaveLength(101);
  });

  it("ファイルの本文を通常のログへ出さない", async () => {
    const { browser, a, b } = await setUp();
    const csv = csvOf(bySource(a, "7", b));
    const logs = [
      vi.spyOn(console, "info").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
      vi.spyOn(console, "log").mockImplementation(() => {}),
    ];

    await commitDataOf(
      await commitCsv(browser, OPERATION, csv, await validationHashOf(browser, csv)),
    );

    const output = JSON.stringify(logs.flatMap((log) => log.mock.calls));
    expect(output).not.toContain(`${a},7,${b}`);
    expect(output).not.toContain("sourceAmount");
  });
});
