import { env } from "cloudflare:workers";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { D1DirectEvaluationRepository } from "../../infrastructure/db/repositories/d1-direct-evaluation-repository";
import {
  insertAccountsLink,
  insertActiveConnection,
} from "../../test/support/accounts-connections";
import { insertAutoDistributionSetting } from "../../test/support/auto-distribution";
import { registerSetting } from "../../test/support/corrections";
import {
  captureAuditLogs,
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
import { createFakeAccounts, type FakeAccounts } from "../../test/support/fake-accounts";
import { signInAsNewUser } from "../../test/support/oauth-login";
import { outboundNetwork } from "../../test/support/outbound-network";
import { insertPointAccount } from "../../test/support/point-ledger";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertUser } from "../../test/support/user-rows";

const ORIGIN_A = "https://accounts-a.example.com";
const MONTH = "2026-09";
const OPERATION = "direct-evaluations";

const HEADER = [
  "recipientProfileUrl",
  "recipientAccountsOrigin",
  "recipientAccountsUserId",
  "recipientProvider",
  "recipientProviderAccountId",
  "recipientProviderUsername",
  "evaluationCriterionId",
  "amount",
  "evaluationAt",
  "memo",
];

let fakeA: FakeAccounts;

// D1はテストファイルごとに分かれるため、各テストを接続先と続きのない状態から始める。
beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM account WHERE provider_id LIKE 'accounts-%'"),
    env.DB.prepare("DELETE FROM accounts_connection"),
    env.DB.prepare("DELETE FROM ledger_follow_up"),
  ]);
  fakeA = createFakeAccounts(ORIGIN_A);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * 直接評価を登録する本人と、本人が管理する2つの評価軸、照合先の接続先A。
 */
interface Scenario {
  browser: TestBrowser;
  userId: string;
  first: string;
  second: string;
  connectionA: string;
}

/**
 * ログインした本人を管理者とする評価軸2つと、利用可能な接続先Aを用意する。
 * 2つ目の評価軸の最小単位は0.5とする。
 */
async function setUp(): Promise<Scenario> {
  const { browser, userId } = await signInAsNewUser();
  const first = await insertEvaluationCriterion({ updatedByUserId: userId });
  const second = await insertEvaluationCriterion({
    updatedByUserId: userId,
    minimumUnits: ["0.5"],
  });
  await insertAdminMember(first, userId);
  await insertAdminMember(second, userId);
  const connectionA = await insertActiveConnection(fakeA, { createdAt: 1 });
  return { browser, userId, first, second, connectionA };
}

/**
 * URLの宛先の行を作る。
 * 指定しない列は、評価対象月だけの評価日時とメモなしにする。
 */
function urlRow(
  profileUrl: string,
  criterionId: string,
  amount: string,
  { evaluationAt = MONTH, memo = "" }: { evaluationAt?: string; memo?: string } = {},
): string[] {
  return [profileUrl, "", "", "", "", "", criterionId, amount, evaluationAt, memo];
}

/**
 * 直接評価のCSVの本文を作る。
 */
function csvOf(...rows: string[][]): string {
  return csvTextOf(HEADER, rows);
}

/**
 * テスト用のAccountsが、指定したURLだけを指定したAccountsユーザーと照合するようにする。
 */
function resolveUrls(matches: Record<string, string>): void {
  fakeA.setResolve((identifier) => {
    const { type: _type, ...values } = identifier as Record<string, string>;
    const accountsUserId = matches[Object.values(values).join(":")];
    return accountsUserId === undefined
      ? { status: "no_match" }
      : { status: "matched", accountsUserId };
  });
}

/**
 * Pointsの本人を作り、接続先AのAccountsユーザーと連携させ、そのIDを返す。
 */
async function insertLinkedUser(connectionId: string, accountsUserId: string): Promise<string> {
  const userId = await insertUser();
  await insertAccountsLink({ userId, connectionId, accountsUserId });
  return userId;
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
 * 操作者の直接評価の初回行を、評価軸・CSVの行番号の組で行番号の順に返す。
 */
async function directEvaluationRowsOf(actorId: string) {
  const { results } = await env.DB.prepare(
    `SELECT evaluation_criterion_id, input_row_number, delta_amount, user_id, memo
    FROM point_ledger_entry
    WHERE actor_user_id = ? AND entry_type = 'DIRECT_EVALUATION' ORDER BY input_row_number`,
  )
    .bind(actorId)
    .all<{
      evaluation_criterion_id: string;
      input_row_number: number;
      delta_amount: string;
      user_id: string | null;
      memo: string | null;
    }>();
  return results;
}

/**
 * 評価軸で分配の引き落としを作った元取引の、CSVの行番号を返す。
 */
async function distributedRowsOf(criterionId: string): Promise<number[]> {
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT origin.input_row_number FROM point_ledger_entry AS entry
    JOIN point_ledger_entry AS origin ON origin.id = entry.origin_ledger_entry_id
    WHERE entry.evaluation_criterion_id = ? AND entry.entry_type = 'DISTRIBUTION_DEBIT'
    ORDER BY origin.input_row_number`,
  )
    .bind(criterionId)
    .all<{ input_row_number: number }>();
  return results.map(({ input_row_number }) => input_row_number);
}

/**
 * 本人に、評価軸Xの累計評価額を持つ本人へ配る自動分配の設定を入れる。
 */
async function withDistributionSetting(actorId: string, userId: string): Promise<void> {
  const x = await insertEvaluationCriterion({ updatedByUserId: actorId });
  await insertPointAccount({
    userId: await insertUser(),
    evaluationCriterionId: x,
    evaluationTotal: "40",
  });
  await registerSetting(actorId, userId, [x], { percent: "50" });
}

// --------------------------------------------------

/**
 * 直接評価のCSVの検証を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
describe("直接評価のCSVの検証", () => {
  it("行ごとの評価軸で照合・受領状態を計算し、評価軸ごとの合計と同じ内容の行の組を返して何も保存しない", async () => {
    const { browser, userId, first, second, connectionA } = await setUp();
    await insertLinkedUser(connectionA, "a-alice");
    resolveUrls({ "https://github.com/alice": "a-alice", "https://github.com/bob": "a-bob" });

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        urlRow("https://github.com/alice", first, "10"),
        urlRow("https://github.com/bob", second, "-1.5", { evaluationAt: "2026-09-15" }),
        urlRow("https://github.com/alice", first, "10"),
      ),
    );

    expect(response.status).toBe(200);
    const { data } = await response.json<{ data: Record<string, unknown> }>();
    expect(data).toEqual({
      rowCount: 3,
      rows: [
        {
          row: 2,
          evaluationCriterionId: first,
          amount: "10",
          evaluationMonth: MONTH,
          evaluationAt: null,
          recipientResolution: {
            result: "MATCHED",
            accountsOrigin: ORIGIN_A,
            accountsUserId: "a-alice",
          },
          receiptStatus: "RECEIVED",
        },
        {
          row: 3,
          evaluationCriterionId: second,
          amount: "-1.5",
          evaluationMonth: MONTH,
          evaluationAt: "2026-09-15",
          recipientResolution: {
            result: "MATCHED",
            accountsOrigin: ORIGIN_A,
            accountsUserId: "a-bob",
          },
          receiptStatus: "UNCLAIMED",
        },
        {
          row: 4,
          evaluationCriterionId: first,
          amount: "10",
          evaluationMonth: MONTH,
          evaluationAt: null,
          recipientResolution: {
            result: "MATCHED",
            accountsOrigin: ORIGIN_A,
            accountsUserId: "a-alice",
          },
          receiptStatus: "RECEIVED",
        },
      ],
      amountTotals: [
        { evaluationCriterionId: first, positiveTotal: "20", negativeTotal: "0" },
        { evaluationCriterionId: second, positiveTotal: "0", negativeTotal: "-1.5" },
      ],
      duplicateGroups: [{ rows: [2, 4], totalAmount: "20" }],
      validationHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(await directEvaluationRowsOf(userId)).toEqual([]);
  });

  it("宛先の列の誤りを、行番号と宛先の列名で業務の検証の前に返す", async () => {
    const { browser, first } = await setUp();

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        ["https://github.com/a", "", "u1", "", "", "", first, "1", MONTH, ""],
        ["not a url", "", "", "", "", "", first, "1", MONTH, ""],
        ["", "", "", "unknown", "", "alice", first, "1", MONTH, ""],
        ["", "", "", "", "", "", first, "1", MONTH, ""],
      ),
    );

    expect(await csvProblemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [
        { row: 2, field: undefined, code: "RECIPIENT_IDENTIFIER_AMBIGUOUS" },
        { row: 3, field: "recipientProfileUrl", code: "RECIPIENT_IDENTIFIER_INVALID" },
        { row: 4, field: "recipientProvider", code: "RECIPIENT_IDENTIFIER_INVALID" },
        { row: 5, field: undefined, code: "RECIPIENT_IDENTIFIER_REQUIRED" },
      ],
      lastCompletedRow: undefined,
    });
    expect(fakeA.resolveRequests).toEqual([]);
  });

  it("管理できない評価軸と最小単位の倍数でない額を、行番号と列名で全行分返し、Accountsへ問い合わせない", async () => {
    const { browser, first, second } = await setUp();
    const { userId: otherId } = await signInAsNewUser();
    const othersPublic = await insertEvaluationCriterion({ updatedByUserId: otherId });
    const othersPrivate = await insertEvaluationCriterion({
      updatedByUserId: otherId,
      isPublic: false,
    });

    const permission = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        urlRow("https://github.com/a", othersPublic, "1"),
        urlRow("https://github.com/a", second, "0.3"),
        urlRow("https://github.com/a", othersPrivate, "1"),
        urlRow("https://github.com/a", first, "1"),
      ),
    );
    expect(await csvProblemOf(permission)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [
        { row: 2, field: "evaluationCriterionId", code: "PERMISSION_DENIED" },
        { row: 3, field: "amount", code: "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT" },
        { row: 4, field: "evaluationCriterionId", code: "RESOURCE_NOT_FOUND" },
      ],
      lastCompletedRow: undefined,
    });
    expect(fakeA.resolveRequests).toEqual([]);
  });

  it("AccountsユーザーIDのoriginの接続先が有効でない行を、行の誤りとして422で返す", async () => {
    const { browser, first } = await setUp();

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(urlRow("https://github.com/a", first, "1"), [
        "",
        "https://accounts-b.example.com",
        "u1",
        "",
        "",
        "",
        first,
        "1",
        MONTH,
        "",
      ]),
    );

    expect(await csvProblemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [{ row: 3, field: undefined, code: "ACCOUNTS_CONNECTION_NOT_ACTIVE" }],
      lastCompletedRow: undefined,
    });
  });

  it("Accountsと通信できなければ、503 DEPENDENCY_UNAVAILABLE を返す", async () => {
    const { browser, first } = await setUp();
    outboundNetwork.use(
      http.all(
        fakeA.resolveEndpoint,
        () => new HttpResponse(null, { status: 429, headers: { "Retry-After": "60" } }),
      ),
    );

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(urlRow("https://github.com/a", first, "1")),
    );

    expect(await csvProblemOf(response)).toMatchObject({
      status: 503,
      code: "DEPENDENCY_UNAVAILABLE",
    });
  });
});

// --------------------------------------------------

/**
 * 直接評価のCSVの確定を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
describe("直接評価のCSVの確定", () => {
  it("行ごとの評価軸で行順に確定し、各行の入力にキーとCSVの行番号を保存する", async () => {
    const { browser, userId, first, second, connectionA } = await setUp();
    const alice = await insertLinkedUser(connectionA, "a-alice");
    resolveUrls({ "https://github.com/alice": "a-alice" });
    const csv = csvOf(
      urlRow("https://github.com/alice", first, "10", { memo: "秘密のメモ" }),
      urlRow("https://github.com/nobody", second, "-1.5"),
    );
    const audits = captureAuditLogs();

    const response = await commitCsv(
      browser,
      OPERATION,
      csv,
      await validationHashOf(browser, csv),
      "direct-key",
    );

    expect(response.status).toBe(200);
    const { data } = await response.json<{ data: CsvRowCommitData }>();
    expect(data).toEqual({
      completion: "COMPLETED",
      completedRowCount: 2,
      lastCompletedRow: 3,
      results: [
        { row: 2, firstLedgerEntryId: expect.any(String) },
        { row: 3, firstLedgerEntryId: expect.any(String) },
      ],
    });
    expect(await directEvaluationRowsOf(userId)).toEqual([
      {
        evaluation_criterion_id: first,
        input_row_number: 2,
        delta_amount: "10",
        user_id: alice,
        memo: "秘密のメモ",
      },
      {
        evaluation_criterion_id: second,
        input_row_number: 3,
        delta_amount: "-1.5",
        user_id: null,
        memo: null,
      },
    ]);
    expect(audits()).toEqual([
      expect.objectContaining({
        operation: "importDirectEvaluationsCsv",
        outcome: "SUCCESS",
        affectedCount: 2,
      }),
    ]);
    expect(JSON.stringify(audits())).not.toContain("秘密のメモ");
  });

  it("確定の前に管理権限を外された行だけなら、403で全行を反映しない", async () => {
    const { browser, userId, first, second } = await setUp();
    const csv = csvOf(
      urlRow("https://github.com/a", first, "1"),
      urlRow("https://github.com/a", second, "1"),
    );
    const validationHash = await validationHashOf(browser, csv);
    await env.DB.prepare(
      "DELETE FROM member WHERE user_id = ? AND organization_id = (SELECT organization_id FROM evaluation_criterion WHERE id = ?)",
    )
      .bind(userId, second)
      .run();

    const response = await commitCsv(browser, OPERATION, csv, validationHash);

    expect(await csvProblemOf(response)).toEqual({
      status: 403,
      code: "PERMISSION_DENIED",
      errors: [{ row: 3, field: "evaluationCriterionId", code: "PERMISSION_DENIED" }],
      lastCompletedRow: undefined,
    });
    expect(await directEvaluationRowsOf(userId)).toEqual([]);
  });

  it("2つ目以降の単位の業務の失敗は、行番号と列名の誤りに確定済みの最後の行番号を付けて返し、確定済みの行を保つ", async () => {
    const { browser, userId, first, connectionA } = await setUp();
    const alice = await insertLinkedUser(connectionA, "a-alice");
    await withDistributionSetting(userId, alice);
    resolveUrls({ "https://github.com/alice": "a-alice" });
    // 自動分配の設定のある本人への正の即時受領の行は、それぞれ1行で単位を閉じる。
    const csv = csvOf(
      urlRow("https://github.com/alice", first, "1"),
      urlRow("https://github.com/alice", first, "1"),
    );
    const validationHash = await validationHashOf(browser, csv);
    // 1つ目の単位を確定した直後に、受取人の口座を金額の上限にする。
    vi.spyOn(D1DirectEvaluationRepository.prototype, "commitUnit").mockImplementationOnce(
      async function (this: D1DirectEvaluationRepository, ...args) {
        // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
        const outcome = await this.commitUnit(...args);
        const max = "9".repeat(30);
        await env.DB.prepare(
          "UPDATE point_account SET balance = ?, evaluation_total = ? WHERE user_id = ? AND evaluation_criterion_id = ?",
        )
          .bind(max, max, alice, first)
          .run();
        return outcome;
      },
    );

    const response = await commitCsv(browser, OPERATION, csv, validationHash);

    expect(await csvProblemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [{ row: 3, field: "amount", code: "AMOUNT_OUT_OF_RANGE" }],
      lastCompletedRow: 2,
    });
    expect((await directEvaluationRowsOf(userId)).map((row) => row.input_row_number)).toEqual([2]);
  });

  it("自動分配の設定のない本人への正の即時受領の行もまとめ、設定のある本人の行で単位を閉じてその行の分配を終えてから次の単位を確定する", async () => {
    const { browser, userId, first, connectionA } = await setUp();
    await insertLinkedUser(connectionA, "a-alice");
    const bob = await insertLinkedUser(connectionA, "a-bob");
    await withDistributionSetting(userId, bob);
    resolveUrls({ "https://github.com/alice": "a-alice", "https://github.com/bob": "a-bob" });
    const commitUnit = vi.spyOn(D1DirectEvaluationRepository.prototype, "commitUnit");
    const csv = csvOf(
      urlRow("https://github.com/alice", first, "1"),
      urlRow("https://github.com/nobody", first, "1"),
      urlRow("https://github.com/alice", first, "1"),
      urlRow("https://github.com/bob", first, "4"),
      urlRow("https://github.com/alice", first, "1"),
      urlRow("https://github.com/bob", first, "-1"),
    );

    const response = await commitCsv(browser, OPERATION, csv, await validationHashOf(browser, csv));

    expect(response.status).toBe(200);
    const { data } = await response.json<{ data: CsvRowCommitData }>();
    expect(data).toMatchObject({ completion: "COMPLETED", completedRowCount: 6 });
    expect(commitUnit.mock.calls.map(([unit]) => unit.entries.length)).toEqual([4, 2]);
    expect(await distributedRowsOf(first)).toEqual([5]);
  });

  it("確定のbatchの直前に受取人が自動分配の設定を有効にしたら、その単位を取り消し、読み直してその行で単位を閉じる", async () => {
    const { browser, userId, first, connectionA } = await setUp();
    const alice = await insertLinkedUser(connectionA, "a-alice");
    resolveUrls({ "https://github.com/alice": "a-alice" });
    const csv = csvOf(
      urlRow("https://github.com/nobody", first, "1"),
      urlRow("https://github.com/alice", first, "4"),
      urlRow("https://github.com/nobody", first, "1"),
    );
    const validationHash = await validationHashOf(browser, csv);
    const commitUnit = vi.spyOn(D1DirectEvaluationRepository.prototype, "commitUnit");
    // 確定の直前の読み直しの直後に、受取人が設定を有効にする。
    vi.spyOn(D1DirectEvaluationRepository.prototype, "readUnitState").mockImplementationOnce(
      async function (this: D1DirectEvaluationRepository, ...args) {
        // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
        const state = await this.readUnitState(...args);
        await withDistributionSetting(userId, alice);
        return state;
      },
    );

    const response = await commitCsv(browser, OPERATION, csv, validationHash);

    expect(response.status).toBe(200);
    const { data } = await response.json<{ data: CsvRowCommitData }>();
    expect(data).toMatchObject({ completion: "COMPLETED", completedRowCount: 3 });
    expect(commitUnit.mock.calls.map(([unit]) => unit.entries.length)).toEqual([3, 2, 1]);
    expect(await distributedRowsOf(first)).toEqual([3]);
  });

  it("確定のbatchの直前に受取人が自動分配の設定を無効にしたら、その行を分配せずに確定し、続きを残さない", async () => {
    const { browser, userId, first, connectionA } = await setUp();
    const alice = await insertLinkedUser(connectionA, "a-alice");
    await withDistributionSetting(userId, alice);
    resolveUrls({ "https://github.com/alice": "a-alice" });
    const csv = csvOf(
      urlRow("https://github.com/alice", first, "4"),
      urlRow("https://github.com/nobody", first, "1"),
    );
    const validationHash = await validationHashOf(browser, csv);
    const commitUnit = vi.spyOn(D1DirectEvaluationRepository.prototype, "commitUnit");
    // 確定の直前の読み直しの直後に、受取人が設定を無効にする。
    vi.spyOn(D1DirectEvaluationRepository.prototype, "readUnitState").mockImplementationOnce(
      async function (this: D1DirectEvaluationRepository, ...args) {
        // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
        const state = await this.readUnitState(...args);
        await insertAutoDistributionSetting({
          userId: alice,
          enabled: false,
          distributionValue: "50",
          targets: [],
          effectiveAt: 1,
        });
        return state;
      },
    );

    const response = await commitCsv(browser, OPERATION, csv, validationHash);

    expect(response.status).toBe(200);
    const { data } = await response.json<{ data: CsvRowCommitData }>();
    expect(data).toMatchObject({ completion: "COMPLETED", completedRowCount: 2 });
    expect(commitUnit.mock.calls.map(([unit]) => unit.entries.length)).toEqual([1, 1]);
    expect(await distributedRowsOf(first)).toEqual([]);
    const followUps = await env.DB.prepare("SELECT COUNT(*) AS count FROM ledger_follow_up").first<{
      count: number;
    }>();
    expect(followUps?.count).toBe(0);
  });

  it("分配を始めない行は100行ずつの単位で確定し、全行をCSVの行番号の順に保存する", async () => {
    const { browser, userId, first } = await setUp();
    const commitUnit = vi.spyOn(D1DirectEvaluationRepository.prototype, "commitUnit");
    const csv = csvOf(
      ...Array.from({ length: 150 }, (_, index) =>
        urlRow(`https://github.com/user${index}`, first, "1"),
      ),
    );

    const response = await commitCsv(browser, OPERATION, csv, await validationHashOf(browser, csv));

    expect(response.status).toBe(200);
    const { data } = await response.json<{ data: CsvRowCommitData }>();
    expect(data).toMatchObject({
      completion: "COMPLETED",
      completedRowCount: 150,
      lastCompletedRow: 151,
    });
    expect(commitUnit.mock.calls.map(([unit]) => unit.entries.length)).toEqual([100, 50]);
    expect((await directEvaluationRowsOf(userId)).map((row) => row.input_row_number)).toEqual(
      Array.from({ length: 150 }, (_, index) => index + 2),
    );
  });
});
