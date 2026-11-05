import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  captureAuditLogs,
  commitCsv,
  csvTextOf,
  previewAndCommitCsv,
  previewCsv,
} from "../../test/support/csv-imports";
import {
  adminUserIdsOf,
  createEvaluationCriterion,
  insertAdminMember,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { insertExchangeRate } from "../../test/support/exchange-rates";
import { notificationsOf } from "../../test/support/notifications";
import { signInAsAppAdmin, signInAsNewUser } from "../../test/support/oauth-login";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertUser, removeAllAppAdmins } from "../../test/support/user-rows";

beforeEach(removeAllAppAdmins);

afterEach(() => {
  vi.restoreAllMocks();
});

const OPERATION = "evaluation-criteria";

const HEADER = [
  "operation",
  "evaluationCriterionId",
  "expectedVersion",
  "status",
  "isPublic",
  "name",
  "description",
  "minimumUnit",
  "transferEnabled",
  "exchangeEnabled",
  "buyNowEnabled",
  "autoDistributionMode",
  "relatedUrl",
] as const;

type Column = (typeof HEADER)[number];

/**
 * 評価軸のCSVの1行を、指定した列だけ値を入れて作る。
 */
function rowOf(cells: Partial<Record<Column, string>>): string[] {
  return HEADER.map((column) => cells[column] ?? "");
}

/**
 * 評価軸のCSVの本文を作る。
 */
function csvOf(...rows: Partial<Record<Column, string>>[]): string {
  return csvTextOf(HEADER, rows.map(rowOf));
}

/**
 * 評価軸の詳細を、作成者の管理用の範囲で取得する。
 */
async function getCriterion(browser: TestBrowser, id: string) {
  const response = await sendJson(browser, "QUERY", `/api/v1/evaluation-criteria/${id}`, {});
  return (await response.json<{ data: Record<string, unknown> }>()).data;
}

/**
 * 評価軸の行が残っているかを返す。
 */
async function criterionExists(id: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT id FROM evaluation_criterion WHERE id = ?")
    .bind(id)
    .first();
  return row !== null;
}

// --------------------------------------------------

/**
 * 評価軸のCSVの検証を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
describe("評価軸のCSVの検証", () => {
  it("作成は初期値に重ね、更新は空欄を維持した全設定を返し、同名の新規行を組にする", async () => {
    const { browser } = await signInAsNewUser();
    const updated = await createEvaluationCriterion(browser, {
      name: "更新する軸",
      relatedUrl: ["https://example.com/a"],
      minimumUnit: "0.5",
    });
    const deleted = await createEvaluationCriterion(browser, { name: "消す軸" });

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        { operation: "SAVE", name: "新しい軸", description: "説明" },
        {
          operation: "SAVE",
          name: "新しい軸",
          description: "別の説明",
          isPublic: "true",
          relatedUrl: "[]",
        },
        {
          operation: "SAVE",
          evaluationCriterionId: updated,
          expectedVersion: "1",
          status: "ACTIVE",
        },
        { operation: "DELETE", evaluationCriterionId: deleted, expectedVersion: "1" },
      ),
    );

    expect(response.status).toBe(200);
    const { data } = await response.json<{ data: Record<string, unknown> }>();
    const defaults = {
      status: "INACTIVE",
      isPublic: false,
      transferEnabled: true,
      exchangeEnabled: true,
      buyNowEnabled: true,
      autoDistributionMode: "OWN_SHARE",
      minimumUnit: "1",
      relatedUrl: [],
    };
    expect(data).toEqual({
      rowCount: 4,
      rows: [
        {
          row: 2,
          action: "CREATE",
          evaluationCriterionId: null,
          expectedVersion: null,
          ...defaults,
          name: "新しい軸",
          description: "説明",
        },
        {
          row: 3,
          action: "CREATE",
          evaluationCriterionId: null,
          expectedVersion: null,
          ...defaults,
          name: "新しい軸",
          description: "別の説明",
          isPublic: true,
        },
        {
          row: 4,
          action: "UPDATE",
          evaluationCriterionId: updated,
          expectedVersion: 1,
          ...defaults,
          name: "更新する軸",
          description: "テスト用の説明",
          status: "ACTIVE",
          minimumUnit: "0.5",
          relatedUrl: ["https://example.com/a"],
        },
        {
          row: 5,
          action: "DELETE",
          evaluationCriterionId: deleted,
          expectedVersion: 1,
          name: "消す軸",
        },
      ],
      summary: { createCount: 2, updateCount: 1, deleteCount: 1 },
      duplicateGroups: [{ rows: [2, 3], totalAmount: null }],
      validationHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(await criterionExists(deleted)).toBe(true);
  });

  it("同じIDの重複・権限・存在・versionの誤りを、全行分まとめて422で返す", async () => {
    const { browser } = await signInAsNewUser();
    const own = await createEvaluationCriterion(browser);
    const { browser: other } = await signInAsNewUser();
    const othersPublic = await createEvaluationCriterion(other, { isPublic: true });
    const othersPrivate = await createEvaluationCriterion(other);

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        { operation: "SAVE", evaluationCriterionId: own, expectedVersion: "1" },
        { operation: "DELETE", evaluationCriterionId: own, expectedVersion: "1" },
        { operation: "SAVE", evaluationCriterionId: othersPublic, expectedVersion: "1" },
        { operation: "SAVE", evaluationCriterionId: othersPrivate, expectedVersion: "1" },
        { operation: "SAVE", evaluationCriterionId: "missing", expectedVersion: "1" },
        { operation: "DELETE", evaluationCriterionId: othersPublic, expectedVersion: "1" },
      ),
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "VALIDATION_FAILED",
      errors: [
        { row: 3, field: "evaluationCriterionId", code: "CSV_DUPLICATE_TARGET" },
        { row: 4, field: "evaluationCriterionId", code: "PERMISSION_DENIED" },
        { row: 5, field: "evaluationCriterionId", code: "RESOURCE_NOT_FOUND" },
        { row: 6, field: "evaluationCriterionId", code: "RESOURCE_NOT_FOUND" },
        { row: 7, field: "evaluationCriterionId", code: "CSV_DUPLICATE_TARGET" },
      ],
    });
  });

  it("作成の名前・説明の空欄、IDとversionの片方だけの指定、削除の行の設定を、列ごとの入力エラーにする", async () => {
    const { browser } = await signInAsNewUser();

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        { operation: "SAVE" },
        { operation: "SAVE", evaluationCriterionId: "x", name: "名前" },
        { operation: "DELETE", evaluationCriterionId: "x", expectedVersion: "1", status: "ACTIVE" },
      ),
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      errors: [
        { row: 2, field: "name", code: "REQUIRED" },
        { row: 2, field: "description", code: "REQUIRED" },
        { row: 3, field: "expectedVersion", code: "REQUIRED" },
        { row: 4, field: "status" },
      ],
    });
  });

  it("21行のファイルを、CSV_TOO_MANY_ROWS にする", async () => {
    const { browser } = await signInAsNewUser();
    const rows = Array.from({ length: 21 }, (_, index) => ({
      operation: "SAVE",
      name: `軸${index}`,
      description: "説明",
    }));

    const response = await previewCsv(browser, OPERATION, csvOf(...rows));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      errors: [{ field: "file", code: "CSV_TOO_MANY_ROWS" }],
    });
  });
});

/**
 * 評価軸のCSVの確定を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 */
describe("評価軸のCSVの確定", () => {
  it("作成・更新・削除と冪等性の結果を一括で確定し、作成者を管理者にして、関連URLを維持・全削除・置換する", async () => {
    const { browser, userId } = await signInAsNewUser();
    const kept = await createEvaluationCriterion(browser, {
      name: "維持",
      relatedUrl: ["https://example.com/kept"],
    });
    const cleared = await createEvaluationCriterion(browser, {
      relatedUrl: ["https://example.com/cleared"],
    });
    const replaced = await createEvaluationCriterion(browser, {
      relatedUrl: ["https://example.com/old"],
    });
    const deleted = await createEvaluationCriterion(browser);
    const csv = csvOf(
      {
        operation: "SAVE",
        name: "新しい軸",
        description: "説明",
        relatedUrl: "https://example.com/1,https://example.com/2",
      },
      { operation: "SAVE", evaluationCriterionId: kept, expectedVersion: "1", minimumUnit: "2" },
      { operation: "SAVE", evaluationCriterionId: cleared, expectedVersion: "1", relatedUrl: "[]" },
      {
        operation: "SAVE",
        evaluationCriterionId: replaced,
        expectedVersion: "1",
        relatedUrl: "https://example.com/new",
      },
      { operation: "DELETE", evaluationCriterionId: deleted, expectedVersion: "1" },
    );
    const preview = await previewCsv(browser, OPERATION, csv);
    const { validationHash } = (await preview.json<{ data: { validationHash: string } }>()).data;
    const auditLogs = captureAuditLogs();

    const response = await commitCsv(browser, OPERATION, csv, validationHash, "criteria-key");
    const replay = await commitCsv(browser, OPERATION, csv, validationHash, "criteria-key");

    expect(response.status).toBe(200);
    const body = await response.json<{
      data: { results: { id: string | null }[] } & Record<string, unknown>;
    }>();
    const createdId = body.data.results[0]!.id!;
    expect(body.data).toEqual({
      completion: "COMPLETED",
      completedRowCount: 5,
      lastCompletedRow: 6,
      results: [
        { row: 2, action: "CREATE", id: expect.any(String), version: 1 },
        { row: 3, action: "UPDATE", id: kept, version: 2 },
        { row: 4, action: "UPDATE", id: cleared, version: 2 },
        { row: 5, action: "UPDATE", id: replaced, version: 2 },
        { row: 6, action: "DELETE", id: null, version: null },
      ],
    });
    expect((await replay.json<{ data: unknown }>()).data).toEqual(body.data);
    expect(await getCriterion(browser, createdId)).toMatchObject({
      name: "新しい軸",
      status: "INACTIVE",
      isPublic: false,
      relatedUrl: ["https://example.com/1", "https://example.com/2"],
      version: 1,
    });
    expect(await adminUserIdsOf(createdId)).toEqual([userId]);
    expect(await getCriterion(browser, kept)).toMatchObject({
      name: "維持",
      minimumUnit: "2",
      relatedUrl: ["https://example.com/kept"],
      version: 2,
    });
    expect(await getCriterion(browser, cleared)).toMatchObject({ relatedUrl: [] });
    expect(await getCriterion(browser, replaced)).toMatchObject({
      relatedUrl: ["https://example.com/new"],
    });
    expect(await criterionExists(deleted)).toBe(false);
    expect(auditLogs()).toEqual([
      expect.objectContaining({
        operation: "commitEvaluationCriteriaCsv",
        resourceType: "EVALUATION_CRITERION",
        outcome: "SUCCESS",
        affectedCount: 5,
      }),
    ]);
  });

  it("利用状態の変更と削除を、共同管理者へ通知する", async () => {
    const { browser } = await signInAsNewUser();
    const activated = await createEvaluationCriterion(browser, { name: "再開する軸" });
    const deleted = await createEvaluationCriterion(browser, { name: "消す軸" });
    const coAdmin = await insertUser();
    await insertAdminMember(activated, coAdmin);
    await insertAdminMember(deleted, coAdmin);

    const response = await previewAndCommitCsv(
      browser,
      OPERATION,
      csvOf(
        {
          operation: "SAVE",
          evaluationCriterionId: activated,
          expectedVersion: "1",
          status: "ACTIVE",
        },
        { operation: "DELETE", evaluationCriterionId: deleted, expectedVersion: "1" },
      ),
    );

    expect(response.status).toBe(200);
    const statusChanges = (await notificationsOf(coAdmin))
      .filter(({ notificationType }) => notificationType === "TARGET_STATUS_CHANGE")
      .map(({ targets, detail }) => ({ targets, detail }));
    expect(statusChanges).toEqual(
      expect.arrayContaining([
        {
          targets: [{ type: "EVALUATION_CRITERION", id: activated, name: "再開する軸" }],
          detail: { status: "ACTIVE" },
        },
        {
          targets: [{ type: "EVALUATION_CRITERION", id: deleted, name: "消す軸" }],
          detail: { status: "DELETED" },
        },
      ]),
    );
    expect(statusChanges).toHaveLength(2);
  });

  it("appAdmin は、管理者でない評価軸も更新できる", async () => {
    const { browser: owner } = await signInAsNewUser();
    const id = await createEvaluationCriterion(owner);
    const { browser } = await signInAsAppAdmin();

    const response = await previewAndCommitCsv(
      browser,
      OPERATION,
      csvOf({ operation: "SAVE", evaluationCriterionId: id, expectedVersion: "1", name: "改名" }),
    );

    expect(response.status).toBe(200);
    expect(await getCriterion(owner, id)).toMatchObject({ name: "改名", version: 2 });
  });

  it("参照されている評価軸の削除は、行を特定しない 409 EVALUATION_CRITERION_IN_USE で全行を反映しない", async () => {
    const { browser } = await signInAsNewUser();
    const referenced = await createEvaluationCriterion(browser);
    const other = await createEvaluationCriterion(browser);
    await insertExchangeRate(other, referenced);
    const csv = csvOf(
      { operation: "SAVE", evaluationCriterionId: other, expectedVersion: "1", name: "改名" },
      { operation: "DELETE", evaluationCriterionId: referenced, expectedVersion: "1" },
    );

    const response = await previewAndCommitCsv(browser, OPERATION, csv);

    expect(response.status).toBe(409);
    const body = await response.json<Record<string, unknown>>();
    expect(body).toMatchObject({ code: "EVALUATION_CRITERION_IN_USE" });
    expect(body.errors).toBeUndefined();
    expect(await criterionExists(referenced)).toBe(true);
    expect(await getCriterion(browser, other)).toMatchObject({ version: 1 });
  });

  it("検証の後に別の要求が評価軸を更新すれば、409 VERSION_CONFLICT を行付きで返して何も保存しない", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const csv = csvOf(
      { operation: "SAVE", name: "新しい軸", description: "説明" },
      { operation: "SAVE", evaluationCriterionId: id, expectedVersion: "1", name: "改名" },
    );
    const preview = await previewCsv(browser, OPERATION, csv);
    const { validationHash } = (await preview.json<{ data: { validationHash: string } }>()).data;
    await env.DB.prepare("UPDATE evaluation_criterion SET version = 2 WHERE id = ?").bind(id).run();
    const countCriteria = () =>
      env.DB.prepare("SELECT count(*) AS count FROM evaluation_criterion").first<number>("count");
    const before = await countCriteria();

    const response = await commitCsv(browser, OPERATION, csv, validationHash);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: "VERSION_CONFLICT",
      errors: [{ row: 3, field: "expectedVersion", code: "VERSION_CONFLICT" }],
    });
    expect(await countCriteria()).toBe(before);
  });
});
