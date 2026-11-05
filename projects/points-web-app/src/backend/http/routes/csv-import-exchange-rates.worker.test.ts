import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { D1ExchangeRateRepository } from "../../infrastructure/db/repositories/d1-exchange-rate-repository";
import {
  captureAuditLogs,
  commitCsv,
  csvTextOf,
  previewAndCommitCsv,
  previewCsv,
} from "../../test/support/csv-imports";
import { createEvaluationCriterion } from "../../test/support/evaluation-criteria";
import { insertExchangeRate } from "../../test/support/exchange-rates";
import { signInAsNewUser } from "../../test/support/oauth-login";
import type { TestBrowser } from "../../test/support/test-browser";
import { removeAllAppAdmins } from "../../test/support/user-rows";

beforeEach(removeAllAppAdmins);

// D1はテストファイルごとに分かれるため、各テストを交換倍率のない状態から始める。
beforeEach(async () => {
  await env.DB.prepare("DELETE FROM exchange_rate").run();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const OPERATION = "exchange-rates";

const HEADER = [
  "operation",
  "sourceEvaluationCriterionId",
  "targetEvaluationCriterionId",
  "multiplier",
  "status",
  "expectedVersion",
];

/**
 * 交換倍率のCSVの本文を作る。
 */
function csvOf(...rows: string[][]): string {
  return csvTextOf(HEADER, rows);
}

/**
 * 交換倍率の行を、交換元・交換先のIDの順にD1から読む。
 */
async function findRateRows() {
  const { results } = await env.DB.prepare(
    `SELECT source_evaluation_criterion_id AS source, target_evaluation_criterion_id AS target,
      multiplier, status, version
    FROM exchange_rate ORDER BY source, target`,
  ).all();
  return results;
}

/**
 * 交換元・交換先の公開の評価軸を、本人の管理で3つ作る。
 */
async function createCriteria(browser: TestBrowser): Promise<[string, string, string]> {
  return [
    await createEvaluationCriterion(browser, { name: "あ", isPublic: true }),
    await createEvaluationCriterion(browser, { name: "い", isPublic: true }),
    await createEvaluationCriterion(browser, { name: "う", isPublic: true }),
  ];
}

// --------------------------------------------------

/**
 * 交換倍率のCSVの検証を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
describe("交換倍率のCSVの検証", () => {
  it("作成・空欄の倍率の更新・削除を、件数と行ごとの結果付きで返し、何も保存しない", async () => {
    const { browser } = await signInAsNewUser();
    const [a, b, c] = await createCriteria(browser);
    await insertExchangeRate(a, c, { multiplier: "3", status: "ACTIVE", version: 2 });
    await insertExchangeRate(b, c, { multiplier: "4" });

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        ["SAVE", a, b, "1.5", "ACTIVE", ""],
        ["SAVE", a, c, "", "DISABLED", "2"],
        ["DELETE", b, c, "", "", "1"],
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("accept-query")).toBe("multipart/form-data");
    const { data } = await response.json<{ data: Record<string, unknown> }>();
    expect(data).toEqual({
      rowCount: 3,
      rows: [
        {
          row: 2,
          action: "CREATE",
          sourceEvaluationCriterionId: a,
          targetEvaluationCriterionId: b,
          multiplier: "1.5",
          status: "ACTIVE",
          version: 1,
        },
        {
          row: 3,
          action: "UPDATE",
          sourceEvaluationCriterionId: a,
          targetEvaluationCriterionId: c,
          multiplier: "3",
          status: "DISABLED",
          version: 3,
        },
        {
          row: 4,
          action: "DELETE",
          sourceEvaluationCriterionId: b,
          targetEvaluationCriterionId: c,
          multiplier: null,
          status: null,
          version: null,
        },
      ],
      summary: { createCount: 1, updateCount: 1, deleteCount: 1 },
      duplicateGroups: [],
      validationHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(await findRateRows()).toHaveLength(2);
  });

  it("同じ方向の2行目以降を CSV_DUPLICATE_TARGET とし、権限・存在・versionの誤りと一緒に全行分を422で返す", async () => {
    const { browser } = await signInAsNewUser();
    const [a, b] = await createCriteria(browser);
    const { browser: other } = await signInAsNewUser();
    const othersPublic = await createEvaluationCriterion(other, { isPublic: true });
    const othersPrivate = await createEvaluationCriterion(other);

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        ["SAVE", a, b, "2", "ACTIVE", ""],
        ["SAVE", a, b, "3", "ACTIVE", ""],
        ["SAVE", a, othersPublic, "2", "ACTIVE", ""],
        ["SAVE", a, othersPrivate, "2", "ACTIVE", ""],
        ["SAVE", b, a, "2", "ACTIVE", "1"],
      ),
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "VALIDATION_FAILED",
      errors: [
        { row: 3, field: "targetEvaluationCriterionId", code: "CSV_DUPLICATE_TARGET" },
        { row: 4, field: "targetEvaluationCriterionId", code: "PERMISSION_DENIED" },
        { row: 5, field: "targetEvaluationCriterionId", code: "RESOURCE_NOT_FOUND" },
        { row: 6, field: "expectedVersion", code: "VERSION_CONFLICT" },
      ],
    });
  });

  it("作成の倍率の空欄と、削除の行の倍率・状態の指定を、列ごとの入力エラーにする", async () => {
    const { browser } = await signInAsNewUser();
    const [a, b] = await createCriteria(browser);

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(["SAVE", a, b, "", "ACTIVE", ""], ["DELETE", b, a, "2", "ACTIVE", "1"]),
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      errors: [
        { row: 2, field: "multiplier", code: "REQUIRED" },
        { row: 3, field: "multiplier" },
        { row: 3, field: "status" },
      ],
    });
  });
});

/**
 * 交換倍率のCSVの確定を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 */
describe("交換倍率のCSVの確定", () => {
  it("全行と冪等性の結果を一括で確定し、同じキーの再送には保存した結果を返して監査を重ねない", async () => {
    const { browser } = await signInAsNewUser();
    const [a, b, c] = await createCriteria(browser);
    await insertExchangeRate(a, c, { multiplier: "3", version: 2 });
    await insertExchangeRate(b, c);
    const csv = csvOf(
      ["SAVE", a, b, "1.5", "ACTIVE", ""],
      ["SAVE", a, c, "", "DISABLED", "2"],
      ["DELETE", b, c, "", "", "1"],
    );
    const preview = await previewCsv(browser, OPERATION, csv);
    const { validationHash } = (await preview.json<{ data: { validationHash: string } }>()).data;
    const auditLogs = captureAuditLogs();

    const response = await commitCsv(browser, OPERATION, csv, validationHash, "rates-key");
    const replay = await commitCsv(browser, OPERATION, csv, validationHash, "rates-key");

    expect(response.status).toBe(200);
    const body = await response.json<{ data: unknown }>();
    expect(body.data).toEqual({
      completion: "COMPLETED",
      completedRowCount: 3,
      lastCompletedRow: 4,
      results: [
        { row: 2, action: "CREATE", id: null, version: 1 },
        { row: 3, action: "UPDATE", id: null, version: 3 },
        { row: 4, action: "DELETE", id: null, version: null },
      ],
    });
    expect(replay.status).toBe(200);
    expect((await replay.json<{ data: unknown }>()).data).toEqual(body.data);
    // 評価軸のIDは乱数のため、並びに依らずに比べる。
    expect(await findRateRows()).toHaveLength(2);
    expect(await findRateRows()).toEqual(
      expect.arrayContaining([
        { source: a, target: b, multiplier: "1.5", status: "ACTIVE", version: 1 },
        { source: a, target: c, multiplier: "3", status: "DISABLED", version: 3 },
      ]),
    );
    expect(auditLogs()).toEqual([
      expect.objectContaining({
        operation: "commitExchangeRatesCsv",
        resourceType: "EXCHANGE_RATE",
        outcome: "SUCCESS",
        affectedCount: 3,
      }),
    ]);
  });

  it("同じキーで別の内容を送ると、409 IDEMPOTENCY_KEY_REUSED にする", async () => {
    const { browser } = await signInAsNewUser();
    const [a, b] = await createCriteria(browser);
    const first = csvOf(["SAVE", a, b, "2", "ACTIVE", ""]);
    const second = csvOf(["SAVE", b, a, "2", "ACTIVE", ""]);
    const hashOf = async (csv: string) =>
      (
        await (
          await previewCsv(browser, OPERATION, csv)
        ).json<{ data: { validationHash: string } }>()
      ).data.validationHash;

    await commitCsv(browser, OPERATION, first, await hashOf(first), "reused-key");
    const response = await commitCsv(
      browser,
      OPERATION,
      second,
      await hashOf(second),
      "reused-key",
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
  });

  it("検証の後に維持する倍率が変われば、409 CONFIRMATION_CHANGED で何も保存しない", async () => {
    const { browser } = await signInAsNewUser();
    const [a, b, c] = await createCriteria(browser);
    await insertExchangeRate(a, c, { multiplier: "3" });
    const csv = csvOf(["SAVE", a, b, "2", "ACTIVE", ""], ["SAVE", a, c, "", "ACTIVE", "1"]);
    const preview = await previewCsv(browser, OPERATION, csv);
    const { validationHash } = (await preview.json<{ data: { validationHash: string } }>()).data;
    await env.DB.prepare("UPDATE exchange_rate SET multiplier = '5'").run();

    const response = await commitCsv(browser, OPERATION, csv, validationHash);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "CONFIRMATION_CHANGED" });
    expect(await findRateRows()).toEqual([
      { source: a, target: c, multiplier: "5", status: "ACTIVE", version: 1 },
    ]);
  });

  it("権限のない行とversionの違う行があれば、403 を全行の誤り付きで返し、versionの違いだけなら409にする", async () => {
    const { browser } = await signInAsNewUser();
    const [a, b] = await createCriteria(browser);
    const { browser: other } = await signInAsNewUser();
    const othersPublic = await createEvaluationCriterion(other, { isPublic: true });
    const conflicting = csvOf(["SAVE", b, a, "2", "ACTIVE", "1"]);

    const denied = await commitCsv(
      browser,
      OPERATION,
      csvOf(["SAVE", a, othersPublic, "2", "ACTIVE", ""], ["SAVE", b, a, "2", "ACTIVE", "1"]),
      "0".repeat(64),
    );
    const conflict = await commitCsv(browser, OPERATION, conflicting, "0".repeat(64));

    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({
      code: "PERMISSION_DENIED",
      errors: [
        { row: 2, code: "PERMISSION_DENIED" },
        { row: 3, code: "VERSION_CONFLICT" },
      ],
    });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({
      code: "VERSION_CONFLICT",
      errors: [{ row: 2, field: "expectedVersion", code: "VERSION_CONFLICT" }],
    });
  });

  it("確定の直前に別の要求が倍率を変えれば、計画し直して行を特定した 409 VERSION_CONFLICT にする", async () => {
    const { browser } = await signInAsNewUser();
    const [a, b, c] = await createCriteria(browser);
    await insertExchangeRate(a, c, { multiplier: "3" });
    const csv = csvOf(["SAVE", a, b, "2", "ACTIVE", ""], ["SAVE", a, c, "4", "ACTIVE", "1"]);
    const preview = await previewCsv(browser, OPERATION, csv);
    const { validationHash } = (await preview.json<{ data: { validationHash: string } }>()).data;
    vi.spyOn(D1ExchangeRateRepository.prototype, "findRates").mockImplementationOnce(
      async function (this: D1ExchangeRateRepository, ...args) {
        // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
        const rates = await this.findRates(...args);
        await env.DB.prepare("UPDATE exchange_rate SET version = version + 1").run();
        return rates;
      },
    );

    const response = await commitCsv(browser, OPERATION, csv, validationHash);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: "VERSION_CONFLICT",
      errors: [{ row: 3, field: "expectedVersion", code: "VERSION_CONFLICT" }],
    });
    expect(await findRateRows()).toEqual([
      { source: a, target: c, multiplier: "3", status: "ACTIVE", version: 2 },
    ]);
  });

  it("Idempotency-Key のない確定は、400 IDEMPOTENCY_KEY_REQUIRED にする", async () => {
    const { browser } = await signInAsNewUser();
    const form = new FormData();
    form.append("file", new File(["a"], "rows.csv"));
    form.append("validationHash", "0".repeat(64));

    const response = await browser.fetch(`/api/v1/csv-imports/${OPERATION}`, {
      method: "POST",
      body: form,
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "IDEMPOTENCY_KEY_REQUIRED" });
  });

  it("評価軸とポイント増減履歴を変えずに、確定した倍率だけを保存する", async () => {
    const { browser } = await signInAsNewUser();
    const [a, b] = await createCriteria(browser);
    const countLedger = () =>
      env.DB.prepare("SELECT count(*) AS count FROM point_ledger_entry").first<number>("count");
    const ledgerCount = await countLedger();

    const response = await previewAndCommitCsv(
      browser,
      OPERATION,
      csvOf(["SAVE", a, b, "2", "ACTIVE", ""]),
    );

    expect(response.status).toBe(200);
    expect(await countLedger()).toBe(ledgerCount);
  });
});
