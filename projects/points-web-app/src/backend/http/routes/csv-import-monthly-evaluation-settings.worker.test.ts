import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  commitCsv,
  type CsvRowCommitData,
  csvProblemOf,
  csvTextOf,
  previewCsv,
} from "../../test/support/csv-imports";
import {
  insertAdminMember,
  insertEvaluationCriterion,
} from "../../test/support/evaluation-criteria";
import {
  closeOpenCorrectionTriggers,
  finishPendingFollowUps,
  insertPendingFollowUp,
  insertReceivedEvaluation,
  insertSetting,
  M1,
  M2,
} from "../../test/support/monthly-evaluation-settings";
import { signInAsNewUser } from "../../test/support/oauth-login";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertUser } from "../../test/support/user-rows";

beforeEach(closeOpenCorrectionTriggers);

const OPERATION = "monthly-evaluation-settings";

const HEADER = [
  "targetEvaluationCriterionId",
  "evaluationMonth",
  "evaluationMode",
  "sourceEvaluationCriterionId",
  "coefficient",
  "expectedVersion",
];

/**
 * 操作者が管理する付与先2つ・3つ目と、操作者が管理しない公開の代用元。
 */
interface Scenario {
  browser: TestBrowser;
  userId: string;
  t1: string;
  t2: string;
  t3: string;
  sourceId: string;
}

/**
 * ログインした本人と、本人が管理する付与先の評価軸・公開の代用元を用意する。
 */
async function setUp(): Promise<Scenario> {
  const { browser, userId } = await signInAsNewUser();
  const managed = async (name: string) => {
    const id = await insertEvaluationCriterion({ updatedByUserId: userId, name });
    await insertAdminMember(id, userId);
    return id;
  };
  return {
    browser,
    userId,
    t1: await managed("付与先1"),
    t2: await managed("付与先2"),
    t3: await managed("付与先3"),
    sourceId: await insertEvaluationCriterion({ updatedByUserId: userId, name: "代用元" }),
  };
}

/**
 * 月別設定のCSVの本文を作る。
 */
function csvOf(...rows: string[][]): string {
  return csvTextOf(HEADER, rows);
}

/**
 * 代用評価の1行を作る。
 */
function substitutionRow(
  targetId: string,
  evaluationMonth: string,
  sourceId: string,
  { coefficient = "0.5", expectedVersion = "" } = {},
): string[] {
  return [targetId, evaluationMonth, "SUBSTITUTION", sourceId, coefficient, expectedVersion];
}

/**
 * 直接評価の1行を作る。
 */
function directRow(targetId: string, evaluationMonth: string, expectedVersion = ""): string[] {
  return [targetId, evaluationMonth, "DIRECT", "", "", expectedVersion];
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
 * 付与先の月別設定のバージョンと契機を、適用開始時刻とCSVの行番号の順にD1から読む。
 */
async function csvVersionsOf(criterionIds: readonly string[]) {
  const { results } = await env.DB.prepare(
    `SELECT v.target_evaluation_criterion_id AS target, v.evaluation_month, v.csv_row_number,
      v.idempotency_key, v.effective_at, t.completed_at AS trigger_completed_at
    FROM monthly_evaluation_setting_version AS v
    LEFT JOIN correction_trigger AS t ON t.monthly_evaluation_setting_version_id = v.id
    WHERE v.target_evaluation_criterion_id IN (SELECT value FROM json_each(?))
    ORDER BY v.effective_at, v.csv_row_number`,
  )
    .bind(JSON.stringify(criterionIds))
    .all<{
      target: string;
      evaluation_month: string;
      csv_row_number: number | null;
      idempotency_key: string;
      effective_at: number;
      trigger_completed_at: number | null;
    }>();
  return results;
}

// --------------------------------------------------

/**
 * 月別設定のCSVの検証を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
describe("月別設定のCSVの検証", () => {
  it("複数の付与先をファイルの記載順に試算し、行ごとの要約と付与先ごとの合計を返して何も保存しない", async () => {
    const { browser, t1, t2, sourceId } = await setUp();
    await insertReceivedEvaluation(sourceId, M2, await insertUser(), "100");

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(substitutionRow(t2, M2, sourceId), directRow(t1, M1)),
    );

    expect(response.status).toBe(200);
    const { data } = await response.json<{ data: Record<string, unknown> }>();
    expect(data).toEqual({
      rowCount: 2,
      rows: [
        {
          row: 2,
          evaluationCriterionId: t2,
          evaluationMonth: M2,
          current: null,
          proposed: {
            evaluationMode: "SUBSTITUTION",
            sourceEvaluationCriterion: {
              hidden: false,
              evaluationCriterionId: sourceId,
              name: "代用元",
            },
            coefficient: "0.5",
          },
          summary: {
            recipientCount: 1,
            unclaimedCount: 0,
            positiveTotal: "50",
            negativeTotal: "0",
          },
        },
        {
          row: 3,
          evaluationCriterionId: t1,
          evaluationMonth: M1,
          current: null,
          proposed: {
            evaluationMode: "DIRECT",
            sourceEvaluationCriterion: null,
            coefficient: null,
          },
          summary: { recipientCount: 0, unclaimedCount: 0, positiveTotal: "0", negativeTotal: "0" },
        },
      ],
      amountTotals: [
        { evaluationCriterionId: t2, positiveTotal: "50", negativeTotal: "0" },
        { evaluationCriterionId: t1, positiveTotal: "0", negativeTotal: "0" },
      ],
      duplicateGroups: [],
      validationHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(await csvVersionsOf([t1, t2])).toEqual([]);
  });

  it("同じ付与先と月の重複・権限のない付与先・前の行で変える月を代用元にする行を、全行分まとめて422で返す", async () => {
    const { browser, userId, t1, t2, sourceId } = await setUp();
    const { userId: otherId } = await signInAsNewUser();
    const othersPrivate = await insertEvaluationCriterion({
      updatedByUserId: otherId,
      isPublic: false,
    });
    const othersPublic = await insertEvaluationCriterion({ updatedByUserId: userId });

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        substitutionRow(t1, M1, sourceId),
        directRow(t1, M1),
        directRow(othersPrivate, M1),
        directRow(othersPublic, M1),
        substitutionRow(t2, M1, t1),
      ),
    );

    expect(await csvProblemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [
        { row: 3, field: "evaluationMonth", code: "CSV_DUPLICATE_TARGET" },
        { row: 4, field: "targetEvaluationCriterionId", code: "RESOURCE_NOT_FOUND" },
        { row: 5, field: "targetEvaluationCriterionId", code: "PERMISSION_DENIED" },
        {
          row: 6,
          field: "sourceEvaluationCriterionId",
          code: "SUBSTITUTION_SOURCE_CHANGED_IN_FILE",
        },
      ],
      lastCompletedRow: undefined,
    });
  });

  it("今の設定に記載順に前の行までの代用関係を重ねて循環する行を、422 SUBSTITUTION_CYCLE とする", async () => {
    const { browser, userId, t1, t2, t3 } = await setUp();
    // t2の同じ月はt3を代用元にしているため、t3→t1の行の後のt1→t2の行で循環する。
    await insertSetting(t2, M1, userId, { mode: "SUBSTITUTION", sourceId: t3, coefficient: "1" });

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(substitutionRow(t3, M1, t1), substitutionRow(t1, M1, t2)),
    );

    expect(await csvProblemOf(response)).toMatchObject({
      status: 422,
      errors: [{ row: 3, field: "sourceEvaluationCriterionId", code: "SUBSTITUTION_CYCLE" }],
    });
  });

  it("後の行で解消する循環も、その行を確定する時点で循環する行として検証で拒否する", async () => {
    const { browser, userId, t1, t2, t3 } = await setUp();
    // t2の同じ月はt1を代用元にしているため、t1→t2の行の時点で循環する。
    // 後の行でt2を直接評価に戻すと全行の後には循環しないが、行順の確定ではt1→t2の行で止まる。
    await insertSetting(t2, M1, userId, { mode: "SUBSTITUTION", sourceId: t1, coefficient: "1" });

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(directRow(t3, M1), substitutionRow(t1, M1, t2), directRow(t2, M1, "1")),
    );

    expect(await csvProblemOf(response)).toMatchObject({
      status: 422,
      errors: [{ row: 3, field: "sourceEvaluationCriterionId", code: "SUBSTITUTION_CYCLE" }],
    });
  });

  it("方式と代用元・係数の組み合わせの誤りを、列の値の誤りとして業務の検証の前に返す", async () => {
    const { browser, t1, sourceId } = await setUp();

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf([t1, M1, "DIRECT", sourceId, "", ""], [t1, M2, "SUBSTITUTION", sourceId, "", ""]),
    );

    expect(await csvProblemOf(response)).toMatchObject({
      status: 422,
      errors: [
        { row: 2, field: "sourceEvaluationCriterionId" },
        { row: 3, field: "coefficient", code: "REQUIRED" },
      ],
    });
  });
});

// --------------------------------------------------

/**
 * 月別設定のCSVの確定を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#行の処理順と重複
 */
describe("月別設定のCSVの確定", () => {
  it("行順に確定し、各行の訂正を終えてから次の行を確定して、バージョンにキーと行番号を保存する", async () => {
    const { browser, t1, t2, sourceId } = await setUp();
    await insertReceivedEvaluation(sourceId, M2, await insertUser(), "100");
    await insertReceivedEvaluation(sourceId, M1, await insertUser(), "10");
    const csv = csvOf(substitutionRow(t2, M2, sourceId), substitutionRow(t1, M1, sourceId));

    const data = await commitDataOf(
      await commitCsv(browser, OPERATION, csv, await validationHashOf(browser, csv), "monthly-key"),
    );

    expect(data).toEqual({
      completion: "COMPLETED",
      completedRowCount: 2,
      lastCompletedRow: 3,
      results: [
        { row: 2, firstLedgerEntryId: null },
        { row: 3, firstLedgerEntryId: null },
      ],
    });
    const versions = await csvVersionsOf([t1, t2]);
    expect(
      versions.map(({ target, evaluation_month, csv_row_number, idempotency_key }) => [
        target,
        evaluation_month,
        csv_row_number,
        idempotency_key,
      ]),
    ).toEqual([
      [t2, M2, 2, "monthly-key"],
      [t1, M1, 3, "monthly-key"],
    ]);
    // 1行目の契機は、2行目のバージョンを確定する前に終わっている。
    expect(versions[0]!.trigger_completed_at).not.toBeNull();
    expect(versions[0]!.trigger_completed_at!).toBeLessThanOrEqual(versions[1]!.effective_at);
    const { results: substituted } = await env.DB.prepare(
      `SELECT evaluation_criterion_id, delta_amount FROM point_ledger_entry
      WHERE entry_type = 'SUBSTITUTION_EVALUATION' AND evaluation_criterion_id IN (?, ?)
      ORDER BY rowid`,
    )
      .bind(t1, t2)
      .all();
    expect(substituted).toEqual([
      { evaluation_criterion_id: t2, delta_amount: "50" },
      { evaluation_criterion_id: t1, delta_amount: "5" },
    ]);
  });

  it("前の行の訂正の分配が待つ間は未完了を返し、同じキーの再送で残りの行を確定する", async () => {
    const { browser, userId, t1, t2, sourceId } = await setUp();
    const sourceEvaluation = await insertReceivedEvaluation(sourceId, M1, await insertUser(), "10");
    // 元評価の初回の分配が残る間は、1行目の契機が組を作らずに待つ。
    await insertPendingFollowUp(userId, [sourceEvaluation]);
    const csv = csvOf(substitutionRow(t1, M1, sourceId), directRow(t2, M2));
    const validationHash = await validationHashOf(browser, csv);
    const send = () => commitCsv(browser, OPERATION, csv, validationHash, "monthly-wait-key");

    const first = await commitDataOf(await send());

    expect(first).toEqual({
      completion: "INCOMPLETE",
      completedRowCount: 1,
      lastCompletedRow: 2,
      results: [{ row: 2, firstLedgerEntryId: null }],
    });
    expect(await csvVersionsOf([t2])).toEqual([]);

    await finishPendingFollowUps([sourceEvaluation]);
    const resumed = await commitDataOf(await send());

    expect(resumed).toMatchObject({
      completion: "COMPLETED",
      completedRowCount: 2,
      lastCompletedRow: 3,
    });
    expect((await csvVersionsOf([t1, t2])).map(({ csv_row_number }) => csv_row_number)).toEqual([
      2, 3,
    ]);
  });

  it("確定の前にversionが変わった行があれば、409 VERSION_CONFLICT で全行を反映しない", async () => {
    const { browser, userId, t1, t2 } = await setUp();
    await insertSetting(t2, M1, userId, { mode: "DIRECT" });
    const csv = csvOf(directRow(t1, M1), directRow(t2, M1, "1"));
    const validationHash = await validationHashOf(browser, csv);
    await env.DB.prepare(
      "UPDATE monthly_evaluation_setting SET version = 2 WHERE target_evaluation_criterion_id = ?",
    )
      .bind(t2)
      .run();

    const response = await commitCsv(browser, OPERATION, csv, validationHash);

    expect(await csvProblemOf(response)).toEqual({
      status: 409,
      code: "VERSION_CONFLICT",
      errors: [{ row: 3, field: "expectedVersion", code: "VERSION_CONFLICT" }],
      lastCompletedRow: undefined,
    });
    expect(await csvVersionsOf([t1])).toEqual([]);
  });

  it("結果の期限が切れた後に同じキーで送ると、409 IDEMPOTENCY_KEY_REUSED とする", async () => {
    const { browser, userId, t1 } = await setUp();
    const csv = csvOf(directRow(t1, M1));
    const validationHash = await validationHashOf(browser, csv);
    await commitDataOf(await commitCsv(browser, OPERATION, csv, validationHash, "monthly-expired"));
    await env.DB.prepare(
      "UPDATE idempotency_result SET expires_at = 1 WHERE user_id = ? AND idempotency_key = ?",
    )
      .bind(userId, "monthly-expired")
      .run();
    const otherCsv = csvOf(directRow(t1, M2));

    const response = await commitCsv(
      browser,
      OPERATION,
      otherCsv,
      await validationHashOf(browser, otherCsv),
      "monthly-expired",
    );

    expect(await csvProblemOf(response)).toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_KEY_REUSED",
    });
    expect(await csvVersionsOf([t1])).toHaveLength(1);
  });
});
