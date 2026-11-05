import { describe, expect, it } from "vite-plus/test";

import { parseAmount } from "../../domain/money/amount";
import { UsecaseError } from "../usecase-error";
import {
  amountTotalsOf,
  csvCommitResponseOf,
  csvCommitResultOf,
  csvRowFailureOf,
  duplicateGroupsOf,
  rowErrorsOfFailure,
  requestHashOf,
  rowHash,
  validationHashOf,
} from "./csv-import";

const REQUEST = {
  scope: {
    owner: { userId: "user_1" },
    operation: "TRANSFER_CSV_COMMIT",
    idempotencyKey: "key_1",
  },
  requestHash: "a".repeat(64),
} as const;

/**
 * CSVの確認・確定で共通の、確認値・結果・確認画面の集計を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvアップロードのapi
 */
describe("確認値", () => {
  it("行の確認値は、確認項目のキーの順によらない", async () => {
    expect(await rowHash({ amount: "1", recipient: "u_1" })).toBe(
      await rowHash({ recipient: "u_1", amount: "1" }),
    );
  });

  it("検証値は、行番号と行の確認値の並びで決まる", async () => {
    const base = await validationHashOf([
      { row: 2, hash: "h2" },
      { row: 3, hash: "h3" },
    ]);

    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(
      await validationHashOf([
        { row: 2, hash: "h2" },
        { row: 4, hash: "h3" },
      ]),
    ).not.toBe(base);
    expect(
      await validationHashOf([
        { row: 3, hash: "h3" },
        { row: 2, hash: "h2" },
      ]),
    ).not.toBe(base);
  });

  it("要求内容の値は、ファイルと検証値のどちらが違っても変わる", async () => {
    const base = await requestHashOf({ fileSha256: "f1", validationHash: "v1" });

    expect(await requestHashOf({ fileSha256: "f2", validationHash: "v1" })).not.toBe(base);
    expect(await requestHashOf({ fileSha256: "f1", validationHash: "v2" })).not.toBe(base);
  });
});

describe("確定の結果", () => {
  it("最初の単位で結果を作り、次の単位で行を書き足して状態を200に保つ", () => {
    const first = csvCommitResultOf(null, {
      request: REQUEST,
      results: [{ row: 2, confirmationHash: "h2" }],
      committedAt: 1_000,
      followUpPending: false,
      inputPending: true,
    });

    expect(first).toMatchObject({
      status: 200,
      expiresAt: null,
      data: {
        completion: "INCOMPLETE",
        completedRowCount: 1,
        lastCompletedRow: 2,
        results: [{ row: 2, confirmationHash: "h2" }],
      },
    });

    const second = csvCommitResultOf(first, {
      request: REQUEST,
      results: [{ row: 4, confirmationHash: "h4" }],
      committedAt: 2_000,
      followUpPending: false,
      inputPending: false,
    });

    expect(second).toMatchObject({
      id: first.id,
      status: 200,
      expiresAt: 2_000 + 86_400_000,
      data: {
        completion: "COMPLETED",
        completedRowCount: 2,
        lastCompletedRow: 4,
        results: [
          { row: 2, confirmationHash: "h2" },
          { row: 4, confirmationHash: "h4" },
        ],
      },
    });
  });

  it("応答では、行の確認値を外す", () => {
    const response = csvCommitResponseOf({
      completion: "COMPLETED",
      completedRowCount: 1,
      lastCompletedRow: 2,
      results: [{ row: 2, firstLedgerEntryId: "ledger_1", confirmationHash: "h2" }],
    });

    expect(response).toEqual({
      completion: "COMPLETED",
      completedRowCount: 1,
      lastCompletedRow: 2,
      results: [{ row: 2, firstLedgerEntryId: "ledger_1" }],
    });
  });
});

describe("duplicateGroupsOf", () => {
  it("同じ内容の行を組にし、金額を扱う行は合計額を返す", () => {
    const groups = duplicateGroupsOf([
      { row: 2, key: "a", amount: parseAmount("1.5") },
      { row: 3, key: "b", amount: parseAmount("1") },
      { row: 5, key: "a", amount: parseAmount("2") },
      { row: 6, key: "a", amount: parseAmount("0.0001") },
    ]);

    expect(groups).toEqual([{ rows: [2, 5, 6], totalAmount: "3.5001" }]);
  });

  it("金額を扱わない行の組は、合計額を null とする", () => {
    expect(
      duplicateGroupsOf([
        { row: 4, key: "x", amount: null },
        { row: 2, key: "y", amount: null },
        { row: 7, key: "y", amount: null },
        { row: 9, key: "x", amount: null },
      ]),
    ).toEqual([
      { rows: [4, 9], totalAmount: null },
      { rows: [2, 7], totalAmount: null },
    ]);
  });
});

describe("amountTotalsOf", () => {
  it("評価軸ごとに、増減の正の合計と負の合計を最初に現れた順で返す", () => {
    const totals = amountTotalsOf([
      { evaluationCriterionId: "axis_b", amount: parseAmount("-1.5") },
      { evaluationCriterionId: "axis_a", amount: parseAmount("2") },
      { evaluationCriterionId: "axis_b", amount: parseAmount("3") },
      { evaluationCriterionId: "axis_b", amount: parseAmount("-0.25") },
      { evaluationCriterionId: "axis_a", amount: parseAmount("0") },
    ]);

    expect(totals).toEqual([
      { evaluationCriterionId: "axis_b", positiveTotal: "3", negativeTotal: "-1.75" },
      { evaluationCriterionId: "axis_a", positiveTotal: "2", negativeTotal: "0" },
    ]);
  });

  it("大きな金額と微小額を、丸めずに足す", () => {
    const totals = amountTotalsOf([
      { evaluationCriterionId: "axis", amount: parseAmount("999999999999999999999999999999") },
      { evaluationCriterionId: "axis", amount: parseAmount("0.0001") },
    ]);

    expect(totals[0]?.positiveTotal).toBe("999999999999999999999999999999.0001");
  });
});

/**
 * 全行の業務の誤りから、検証と確定の最上位のコードを決めることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 */
describe("csvRowFailureOf", () => {
  const errorOf = (row: number, code: string) => ({ row, code, message: "m" });

  it("検証は、権限と version の誤りだけでも 422 VALIDATION_FAILED にする", () => {
    const errors = [errorOf(2, "PERMISSION_DENIED")];

    const failure = csvRowFailureOf(errors, "PREVIEW");

    expect(failure.code).toBe("VALIDATION_FAILED");
    expect(failure.details.errors).toEqual(errors);
  });

  it.each([
    [["VERSION_CONFLICT", "PERMISSION_DENIED", "CSV_DUPLICATE_TARGET"], "VALIDATION_FAILED"],
    [["VERSION_CONFLICT", "PERMISSION_DENIED"], "PERMISSION_DENIED"],
    [["VERSION_CONFLICT"], "VERSION_CONFLICT"],
    [["INSUFFICIENT_BALANCE", "VERSION_CONFLICT"], "VERSION_CONFLICT"],
    [["INSUFFICIENT_BALANCE", "EXCHANGE_DISABLED"], "INSUFFICIENT_BALANCE"],
    [["EXCHANGE_DISABLED", "INSUFFICIENT_BALANCE"], "EXCHANGE_DISABLED"],
    [["INSUFFICIENT_BALANCE", "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT"], "VALIDATION_FAILED"],
  ])("確定は、行の誤り %j を %s にし、全行の誤りを返す", (codes, expected) => {
    const errors = codes.map((code, index) => errorOf(index + 2, code));

    const failure = csvRowFailureOf(errors, "COMMIT");

    expect(failure.code).toBe(expected);
    expect(failure.details.errors).toEqual(errors);
  });
});

/**
 * 行の計算の業務の失敗を、行番号付きの誤りにすることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
describe("rowErrorsOfFailure", () => {
  it("入力エラーは、項目名をそのまま列名にして行番号を付ける", () => {
    const failure = new UsecaseError("VALIDATION_FAILED", {
      errors: [{ field: "amount", code: "AMOUNT_OUT_OF_RANGE", message: "m" }],
    });

    expect(rowErrorsOfFailure(4, failure)).toEqual([
      { row: 4, field: "amount", code: "AMOUNT_OUT_OF_RANGE", message: "m" },
    ]);
  });

  it("操作固有のコードは、列を持たない行の誤りにする", () => {
    expect(rowErrorsOfFailure(3, new UsecaseError("INSUFFICIENT_BALANCE"))).toEqual([
      { row: 3, code: "INSUFFICIENT_BALANCE", message: expect.any(String) },
    ]);
  });
});
