import { createExecutionContext, createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createApp } from "../../app";
import { D1_CALL_LIMIT_PER_WORKER_INVOCATION } from "../../domain/distribution/distribution-limits";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import { CountingD1Database } from "../../infrastructure/db/counting-d1-database";
import { D1DirectEvaluationRepository } from "../../infrastructure/db/repositories/d1-direct-evaluation-repository";
import {
  insertAccountsLink,
  insertActiveConnection,
} from "../../test/support/accounts-connections";
import { insertAutoDistributionSetting } from "../../test/support/auto-distribution";
import {
  insertAdminMember,
  insertEvaluationCriterion,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { createFakeAccounts, type FakeAccounts } from "../../test/support/fake-accounts";
import { signInAsNewUser } from "../../test/support/oauth-login";
import { notificationsOf, pointResultsOf } from "../../test/support/notifications";
import { outboundNetwork } from "../../test/support/outbound-network";
import { insertPointAccount } from "../../test/support/point-ledger";
import { insertPointPackage } from "../../test/support/point-packages";
import type { TestBrowser, TestWorker } from "../../test/support/test-browser";
import { insertUser } from "../../test/support/user-rows";
import worker from "../../test/support/worker-entry";

const ORIGIN_A = "https://accounts-a.example.com";
const ORIGIN_B = "https://accounts-b.example.com";
const PREVIEW_PATH = "/api/v1/direct-evaluations/preview";
const COMMIT_PATH = "/api/v1/direct-evaluations";
const MONTH = "2026-09";

/**
 * 確認の応答の1件。
 */
interface PreviewEntry {
  recipientResolution: {
    result: "MATCHED" | "NO_MATCH";
    accountsOrigin: string | null;
    accountsUserId: string | null;
  };
  receiptStatus: "RECEIVED" | "UNCLAIMED";
  amount: string;
  evaluationMonth: string;
  evaluationAt: string | null;
}

/**
 * 登録の応答の`data`。
 */
interface CommitData {
  evaluationCriterionId: string;
  entries: (PreviewEntry & {
    firstLedgerEntryId: string;
    memo: string | null;
    recipient: unknown;
  })[];
  completion: "COMPLETED" | "INCOMPLETE";
}

/**
 * 直接評価を登録する評価軸と、その管理者・照合先の接続先。
 */
interface Scenario {
  browser: TestBrowser;
  userId: string;
  criterionId: string;
  connectionA: string;
}

let fakeA: FakeAccounts;
let fakeB: FakeAccounts;

// D1はテストファイルごとに分かれるため、各テストを接続先と続きのない状態から始める。
beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM account WHERE provider_id LIKE 'accounts-%'"),
    env.DB.prepare("DELETE FROM accounts_connection"),
    env.DB.prepare("DELETE FROM ledger_follow_up"),
  ]);
  fakeA = createFakeAccounts(ORIGIN_A);
  fakeB = createFakeAccounts(ORIGIN_B);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * ログインした本人を管理者とする評価軸と、利用可能な接続先Aを用意する。
 */
async function setUp({
  minimumUnits = ["1"],
  worker,
}: { minimumUnits?: string[]; worker?: TestWorker } = {}): Promise<Scenario> {
  const { browser, userId } = await signInAsNewUser(worker);
  const criterionId = await insertEvaluationCriterion({ updatedByUserId: userId, minimumUnits });
  await insertAdminMember(criterionId, userId);
  const connectionA = await insertActiveConnection(fakeA, { createdAt: 1 });
  return { browser, userId, criterionId, connectionA };
}

/**
 * 要求ごとにPointsのD1の呼び出しを数えるD1を作り、Honoアプリへ送るWorkerを作る。
 * `lastCallCount`は、最後の要求のD1の呼び出し回数を返す。
 */
function createCountingWorker(): { worker: TestWorker; lastCallCount: () => number } {
  const app = createApp();
  let database: CountingD1Database | undefined;
  return {
    worker: {
      fetch: async (request) => {
        database = new CountingD1Database(env.DB);
        return app.fetch(request, { ...env, DB: database }, createExecutionContext());
      },
    },
    lastCallCount: () => database!.callCount,
  };
}

/**
 * テスト用のAccountsの照合結果を、識別子のキー（`種類:値`）ごとのAccountsユーザーIDで決める。
 */
function resolveWith(fake: FakeAccounts, matches: Record<string, string>): void {
  fake.setResolve((identifier) => {
    const accountsUserId = matches[identifierKeyOf(identifier)];
    return accountsUserId === undefined
      ? { status: "no_match" }
      : { status: "matched", accountsUserId };
  });
}

/**
 * 識別子を、`種類:値`（Providerの識別子は`種類:Provider:値`）のキーにする。
 */
function identifierKeyOf(identifier: unknown): string {
  const { type, ...values } = identifier as Record<string, string>;
  return [type, ...Object.values(values)].join(":");
}

/**
 * URL候補の宛先を作る。
 */
function urlRecipient(...profileUrls: string[]) {
  return { type: "URL", profileUrls };
}

/**
 * 評価の1件を作る。
 * 指定しない項目は、額100・評価対象月だけの評価日時にする。
 */
function entryOf(recipient: unknown, overrides: Record<string, unknown> = {}) {
  return { recipient, amount: "100", evaluationAt: MONTH, ...overrides };
}

/**
 * 確認を送る。
 */
function preview(browser: TestBrowser, body: unknown): Promise<Response> {
  return sendJson(browser, "QUERY", PREVIEW_PATH, body);
}

/**
 * 登録を、指定した`Idempotency-Key`で送る。
 */
function commit(browser: TestBrowser, body: unknown, idempotencyKey: string): Promise<Response> {
  return sendJson(browser, "POST", COMMIT_PATH, body, { "idempotency-key": idempotencyKey });
}

/**
 * 確認の応答の`data`を返す。
 */
async function previewData(
  browser: TestBrowser,
  body: unknown,
): Promise<{ entries: PreviewEntry[]; validationHash: string }> {
  const response = await preview(browser, body);
  expect(response.status).toBe(200);
  return (await response.json<{ data: { entries: PreviewEntry[]; validationHash: string } }>())
    .data;
}

/**
 * 確認してから、その`validationHash`で登録し、応答を返す。
 */
async function previewAndCommit(
  browser: TestBrowser,
  body: { evaluationCriterionId: string; entries: unknown[] },
  idempotencyKey = crypto.randomUUID(),
): Promise<Response> {
  const { validationHash } = await previewData(browser, body);
  return commit(browser, { ...body, validationHash }, idempotencyKey);
}

/**
 * Problem Detailsの状態・`code`・`errors`を返す。
 */
async function problemOf(response: Response) {
  const body = await response.json<{ code: string; errors?: { field?: string; code: string }[] }>();
  return {
    status: response.status,
    code: body.code,
    errors: body.errors?.map(({ field, code }) => ({ field, code })),
  };
}

/**
 * 評価軸の直接評価の初回行を、入力の番号の順にD1から読む。
 */
async function directEvaluationRows(criterionId: string) {
  const { results } = await env.DB.prepare(
    `SELECT id, delta_amount, affects_evaluation_total, evaluation_month, evaluation_at, created_at,
      origin_ledger_entry_id, target_ledger_entry_id, recipient_key, user_id, recipient_type,
      recipient_profile_urls, recipient_accounts_origin, recipient_accounts_user_id,
      recipient_provider, recipient_provider_username, resolution_result, resolved_accounts_origin,
      resolved_accounts_user_id, resolved_at, received_at, receipt_accounts_origin,
      actor_user_id, request_id, idempotency_key, input_row_number, memo,
      monthly_evaluation_setting_version_id
    FROM point_ledger_entry
    WHERE evaluation_criterion_id = ? AND entry_type = 'DIRECT_EVALUATION'
    ORDER BY input_row_number`,
  )
    .bind(criterionId)
    .all<Record<string, unknown>>();
  return results;
}

/**
 * 評価軸の分配の受取の行を、受取人の順にD1から読む。
 */
async function creditsOf(criterionId: string) {
  const { results } = await env.DB.prepare(
    `SELECT user_id, delta_amount FROM point_ledger_entry
    WHERE evaluation_criterion_id = ? AND entry_type = 'DISTRIBUTION_CREDIT'
    ORDER BY user_id, created_at, id`,
  )
    .bind(criterionId)
    .all<{ user_id: string; delta_amount: string }>();
  return results;
}

/**
 * 本人と評価軸の口座の残高・累計評価額をD1から読む。
 */
function accountOf(userId: string, criterionId: string) {
  return env.DB.prepare(
    "SELECT balance, evaluation_total FROM point_account WHERE user_id = ? AND evaluation_criterion_id = ?",
  )
    .bind(userId, criterionId)
    .first<{ balance: string; evaluation_total: string }>();
}

/**
 * 操作者の直接評価の確定の、冪等性の結果の行をD1から読む。
 */
function storedResultOf(userId: string, idempotencyKey: string) {
  return env.DB.prepare(
    `SELECT result_body, follow_up_pending, input_pending, expires_at FROM idempotency_result
    WHERE user_id = ? AND operation = 'DIRECT_EVALUATION_COMMIT' AND idempotency_key = ?`,
  )
    .bind(userId, idempotencyKey)
    .first<{
      result_body: string;
      follow_up_pending: number;
      input_pending: number;
      expires_at: number | null;
    }>();
}

/**
 * 本人の、1つの評価軸を割合1で構成するパッケージへ割合で配る自動分配の設定を入れる。
 */
async function registerSetting(
  userId: string,
  percent: string,
  axisId: string,
  actorId: string,
): Promise<void> {
  const pointPackageId = await insertPointPackage(actorId, [
    { effectiveAt: 0, components: [{ type: "AXIS", id: axisId, weight: 1 }] },
  ]);
  await insertAutoDistributionSetting({
    userId,
    distributionValue: percent,
    targets: [{ pointPackageId, weight: 1 }],
    effectiveAt: 0,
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
 * 構造化ログの監査の出力を捕まえ、監査の記録を返す関数を作る。
 */
function captureAudits(): () => Record<string, unknown>[] {
  const output = vi.spyOn(console, "info").mockImplementation(() => {});
  return () =>
    output.mock.calls
      .flat()
      .map((entry) => entry as Record<string, unknown>)
      .filter((entry) => entry.event === "AUDIT");
}

// --------------------------------------------------

/**
 * 確認と登録の、本文の検証を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価のapi
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#宛先の指定
 */
describe("直接評価の本文の検証", () => {
  it.each<[string, unknown, { field: string; code: string }]>([
    [
      "種類がない",
      {},
      { field: "entries.0.recipient.type", code: "RECIPIENT_IDENTIFIER_REQUIRED" },
    ],
    [
      "未知の種類",
      { type: "EMAIL" },
      { field: "entries.0.recipient.type", code: "RECIPIENT_IDENTIFIER_REQUIRED" },
    ],
    [
      "組の片方がない",
      { type: "PROVIDER_USERNAME", provider: "github" },
      { field: "entries.0.recipient.providerUsername", code: "RECIPIENT_IDENTIFIER_REQUIRED" },
    ],
    [
      "空の値",
      { type: "ACCOUNTS_USER", accountsOrigin: ORIGIN_A, accountsUserId: "" },
      { field: "entries.0.recipient.accountsUserId", code: "RECIPIENT_IDENTIFIER_REQUIRED" },
    ],
    [
      "別の種類の項目を含む",
      { type: "URL", profileUrls: ["https://github.com/alice"], provider: "github" },
      { field: "entries.0.recipient", code: "RECIPIENT_IDENTIFIER_AMBIGUOUS" },
    ],
    [
      "URL候補が0件",
      { type: "URL", profileUrls: [] },
      { field: "entries.0.recipient.profileUrls", code: "RECIPIENT_IDENTIFIER_INVALID" },
    ],
    [
      "URL候補が6件",
      urlRecipient(...Array.from({ length: 6 }, (_, i) => `https://github.com/user${i}`)),
      { field: "entries.0.recipient.profileUrls", code: "RECIPIENT_IDENTIFIER_INVALID" },
    ],
    [
      "URL候補が513文字",
      urlRecipient("https://github.com/alice", `https://github.com/${"a".repeat(494)}`),
      { field: "entries.0.recipient.profileUrls.1", code: "RECIPIENT_IDENTIFIER_INVALID" },
    ],
    [
      "URL候補が正規化できない",
      urlRecipient("https://github.com/alice", "http://github.com/bob"),
      { field: "entries.0.recipient.profileUrls.1", code: "RECIPIENT_IDENTIFIER_INVALID" },
    ],
    [
      "URL候補が空",
      urlRecipient(""),
      { field: "entries.0.recipient.profileUrls.0", code: "RECIPIENT_IDENTIFIER_INVALID" },
    ],
    [
      "originの形式が違う",
      { type: "ACCOUNTS_USER", accountsOrigin: `${ORIGIN_A}/path`, accountsUserId: "u1" },
      { field: "entries.0.recipient.accountsOrigin", code: "RECIPIENT_IDENTIFIER_INVALID" },
    ],
    [
      "AccountsユーザーIDがUTF-8で257bytes",
      { type: "ACCOUNTS_USER", accountsOrigin: ORIGIN_A, accountsUserId: `${"あ".repeat(85)}aa` },
      { field: "entries.0.recipient.accountsUserId", code: "RECIPIENT_IDENTIFIER_INVALID" },
    ],
    [
      "Provider表にないProvider",
      { type: "PROVIDER_ACCOUNT", provider: "facebook", providerAccountId: "1" },
      { field: "entries.0.recipient.provider", code: "RECIPIENT_IDENTIFIER_INVALID" },
    ],
  ])("宛先の%s場合は、宛先の項目のパスとコードで422を返す", async (_, recipient, error) => {
    const { browser } = await signInAsNewUser();

    const response = await preview(browser, {
      evaluationCriterionId: "criterion",
      entries: [entryOf(recipient)],
    });

    expect(await problemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [error],
    });
  });

  it("件ごとの項目の誤りを、すべて項目のパスで返す", async () => {
    const { browser } = await signInAsNewUser();
    const recipient = urlRecipient("https://github.com/alice");

    const response = await preview(browser, {
      evaluationCriterionId: "criterion",
      entries: [
        entryOf(recipient),
        entryOf(recipient, { evaluationAt: "2026-02-30" }),
        entryOf(recipient, { amount: "1.00001" }),
        entryOf(recipient, { memo: "あ".repeat(201) }),
        entryOf(recipient, { evaluationAt: "2026-09-01T10:00:00+09:00" }),
      ],
    });

    const problem = await problemOf(response);
    expect(problem).toMatchObject({ status: 422, code: "VALIDATION_FAILED" });
    expect(problem.errors?.map(({ field }) => field)).toEqual([
      "entries.1.evaluationAt",
      "entries.2.amount",
      "entries.3.memo",
      "entries.4.evaluationAt",
    ]);
  });

  it("評価は1〜100件とする", async () => {
    const { browser } = await signInAsNewUser();
    const entry = entryOf(urlRecipient("https://github.com/alice"));

    const empty = await preview(browser, { evaluationCriterionId: "criterion", entries: [] });
    const tooMany = await preview(browser, {
      evaluationCriterionId: "criterion",
      entries: Array.from({ length: 101 }, () => entry),
    });

    expect(await problemOf(empty)).toMatchObject({ status: 422, errors: [{ field: "entries" }] });
    expect(await problemOf(tooMany)).toMatchObject({ status: 422, errors: [{ field: "entries" }] });
  });

  it("通常のJSONの上限を超えても1MiBまでは受け付け、それを超える本文は413で拒否する", async () => {
    const { browser, criterionId } = await setUp();
    const memo = "a".repeat(200);
    // 1件あたり約2.8KBの本文を100件で、通常の上限（256KiB）を超える大きさにする。
    const largeEntry = entryOf(
      urlRecipient(
        ...Array.from({ length: 5 }, (_, i) => `https://github.com/${i}${"a".repeat(480)}`),
      ),
      { memo },
    );

    const accepted = await preview(browser, {
      evaluationCriterionId: criterionId,
      entries: Array.from({ length: 100 }, () => largeEntry),
    });
    const rejected = await preview(browser, {
      evaluationCriterionId: criterionId,
      entries: [entryOf(urlRecipient("https://github.com/alice"), { memo: "a".repeat(1_048_576) })],
    });

    expect(accepted.status).toBe(200);
    expect(await problemOf(rejected)).toMatchObject({
      status: 413,
      code: "REQUEST_BODY_TOO_LARGE",
    });
  });
});

/**
 * 確認と登録で共通の、権限・金額・評価方式・照合の検証を、確認で確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1direct-evaluationspreview
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 */
describe("直接評価の確認", () => {
  it("管理者でない本人には、非公開の軸を404、公開の軸を403で拒否する", async () => {
    const owner = await signInAsNewUser();
    const other = await signInAsNewUser();
    const privateId = await insertEvaluationCriterion({
      updatedByUserId: owner.userId,
      isPublic: false,
    });
    const publicId = await insertEvaluationCriterion({ updatedByUserId: owner.userId });
    const entries = [entryOf(urlRecipient("https://github.com/alice"))];

    const hidden = await preview(other.browser, { evaluationCriterionId: privateId, entries });
    const visible = await preview(other.browser, { evaluationCriterionId: publicId, entries });

    expect(await problemOf(hidden)).toMatchObject({ status: 404, code: "RESOURCE_NOT_FOUND" });
    expect(await problemOf(visible)).toMatchObject({ status: 403, code: "PERMISSION_DENIED" });
  });

  it("最小単位の倍数でない額と、直接評価を採用していない月を、まとめて422で返し、Accountsへ問い合わせない", async () => {
    const { browser, userId, criterionId } = await setUp({ minimumUnits: ["0.5"] });
    await insertSubstitutionMonth(criterionId, "2026-10", userId);
    const recipient = urlRecipient("https://github.com/alice");

    const response = await preview(browser, {
      evaluationCriterionId: criterionId,
      entries: [
        entryOf(recipient, { amount: "1.5" }),
        entryOf(recipient, { amount: "0.3" }),
        entryOf(recipient, { evaluationAt: "2026-10-01" }),
        entryOf(recipient, { amount: "-0.25", evaluationAt: "2026-10" }),
      ],
    });

    expect(await problemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [
        { field: "entries.1.amount", code: "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT" },
        { field: "entries.2.evaluationAt", code: "EVALUATION_MODE_NOT_DIRECT" },
        { field: "entries.3.amount", code: "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT" },
        { field: "entries.3.evaluationAt", code: "EVALUATION_MODE_NOT_DIRECT" },
      ],
    });
    expect(fakeA.resolveRequests).toEqual([]);
  });

  it("代用評価から直接評価へ戻した月は、戻した後の直接評価として受け付ける", async () => {
    const { browser, userId, criterionId } = await setUp();
    await insertSubstitutionMonth(criterionId, "2026-10", userId);
    // 代用評価のバージョンより後に、直接評価へ戻したバージョンを入れる。
    await env.DB.prepare(
      `INSERT INTO monthly_evaluation_setting_version
        (id, target_evaluation_criterion_id, evaluation_month, evaluation_mode, actor_user_id, request_id, idempotency_key, effective_at, confirmation_hash)
      VALUES (?, ?, '2026-10', 'DIRECT', ?, 'req_test', ?, 1, '')`,
    )
      .bind(createPrefixedId("mesver"), criterionId, userId, crypto.randomUUID())
      .run();

    const { entries } = await previewData(browser, {
      evaluationCriterionId: criterionId,
      entries: [entryOf(urlRecipient("https://github.com/alice"), { evaluationAt: "2026-10" })],
    });

    expect(entries).toEqual([expect.objectContaining({ evaluationMonth: "2026-10" })]);
  });

  it("有効な接続先がない場合と、AccountsユーザーIDのoriginの接続先が有効でない場合は、409で拒否する", async () => {
    const { browser, criterionId } = await setUp();
    const accountsUser = { type: "ACCOUNTS_USER", accountsOrigin: ORIGIN_B, accountsUserId: "u1" };

    const inactiveOrigin = await preview(browser, {
      evaluationCriterionId: criterionId,
      entries: [entryOf(urlRecipient("https://github.com/alice")), entryOf(accountsUser)],
    });
    await env.DB.prepare("DELETE FROM accounts_connection").run();
    const noConnection = await preview(browser, {
      evaluationCriterionId: criterionId,
      entries: [entryOf(urlRecipient("https://github.com/alice"))],
    });

    expect(await problemOf(inactiveOrigin)).toMatchObject({
      status: 409,
      code: "ACCOUNTS_CONNECTION_NOT_ACTIVE",
    });
    expect(await problemOf(noConnection)).toMatchObject({
      status: 409,
      code: "ACCOUNTS_CONNECTION_NOT_ACTIVE",
    });
    expect(fakeA.resolveRequests).toEqual([]);
  });

  it("接続先を作成順に問い合わせ、見つかった接続先の人物を選び、Points連携の有無で受領状態を決める", async () => {
    const { browser, criterionId } = await setUp();
    // 後に入れた接続先Bを、作成日時ではAより前にする。
    const connectionB = await insertActiveConnection(fakeB, { createdAt: 0 });
    resolveWith(fakeB, {
      "url:https://github.com/both": "b-both",
      "url:https://github.com/b": "b-b",
    });
    resolveWith(fakeA, {
      "url:https://github.com/both": "a-both",
      "url:https://github.com/a": "a-a",
      "provider_username:github:Alice": "a-alice",
    });
    await insertLinkedUser(connectionB, "b-both");

    const { entries } = await previewData(browser, {
      evaluationCriterionId: criterionId,
      entries: [
        entryOf(urlRecipient("https://github.com/both")),
        entryOf(urlRecipient("https://github.com/a", "https://github.com/b")),
        entryOf({ type: "PROVIDER_USERNAME", provider: "github", providerUsername: "Alice" }),
        entryOf(urlRecipient("https://github.com/none")),
      ],
    });

    expect(
      entries.map(({ recipientResolution, receiptStatus }) => ({
        ...recipientResolution,
        receiptStatus,
      })),
    ).toEqual([
      {
        result: "MATCHED",
        accountsOrigin: ORIGIN_B,
        accountsUserId: "b-both",
        receiptStatus: "RECEIVED",
      },
      {
        result: "MATCHED",
        accountsOrigin: ORIGIN_B,
        accountsUserId: "b-b",
        receiptStatus: "UNCLAIMED",
      },
      {
        result: "MATCHED",
        accountsOrigin: ORIGIN_A,
        accountsUserId: "a-alice",
        receiptStatus: "UNCLAIMED",
      },
      {
        result: "NO_MATCH",
        accountsOrigin: null,
        accountsUserId: null,
        receiptStatus: "UNCLAIMED",
      },
    ]);
    // Bで見つかった宛先は、Aへ問い合わせない。
    expect(fakeA.resolveRequests).toEqual([
      [
        { type: "provider_username", provider: "github", username: "Alice" },
        { type: "url", url: "https://github.com/none" },
      ],
    ]);
  });

  it("AccountsユーザーIDは指定したoriginの接続先だけへ問い合わせ、同じ識別子は1回だけ送る", async () => {
    const { browser, criterionId } = await setUp();
    await insertActiveConnection(fakeB, { createdAt: 2 });
    resolveWith(fakeB, { "accounts_user:u1": "u1" });
    const accountsUser = { type: "ACCOUNTS_USER", accountsOrigin: ORIGIN_B, accountsUserId: "u1" };
    const url = urlRecipient("https://github.com/alice");

    const { entries } = await previewData(browser, {
      evaluationCriterionId: criterionId,
      entries: [entryOf(accountsUser), entryOf(url), entryOf(accountsUser), entryOf(url)],
    });

    expect(entries.map(({ recipientResolution }) => recipientResolution.result)).toEqual([
      "MATCHED",
      "NO_MATCH",
      "MATCHED",
      "NO_MATCH",
    ]);
    expect(fakeA.resolveRequests).toEqual([[{ type: "url", url: "https://github.com/alice" }]]);
    expect(fakeB.resolveRequests).toEqual([
      [
        { type: "accounts_user", accountsUserId: "u1" },
        { type: "url", url: "https://github.com/alice" },
      ],
    ]);
  });

  it("Accountsが受付できない入力と回答した候補を、宛先の項目のパスで422として返す", async () => {
    const { browser, criterionId } = await setUp();
    fakeA.setResolve((identifier) =>
      identifierKeyOf(identifier) === "url:https://github.com/bad"
        ? { status: "invalid_input" }
        : { status: "no_match" },
    );

    const response = await preview(browser, {
      evaluationCriterionId: criterionId,
      entries: [
        entryOf(urlRecipient("https://github.com/alice")),
        entryOf(urlRecipient("https://github.com/alice", "https://github.com/bad")),
      ],
    });

    expect(await problemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [
        { field: "entries.1.recipient.profileUrls.1", code: "RECIPIENT_IDENTIFIER_INVALID" },
      ],
    });
  });

  it.each<[string, () => void, { status: number; code: string; retryAfter: string | null }]>([
    [
      "回数制限",
      () =>
        outboundNetwork.use(
          http.all(
            fakeA.resolveEndpoint,
            () => new HttpResponse(null, { status: 429, headers: { "Retry-After": "60" } }),
          ),
        ),
      { status: 503, code: "DEPENDENCY_UNAVAILABLE", retryAfter: "60" },
    ],
    [
      "契約と合わない応答",
      () =>
        outboundNetwork.use(
          http.all(fakeA.resolveEndpoint, () => HttpResponse.json({ results: "invalid" })),
        ),
      { status: 502, code: "DEPENDENCY_UNAVAILABLE", retryAfter: null },
    ],
    [
      "メタデータの取得",
      () =>
        outboundNetwork.use(
          http.get(
            `${ORIGIN_A}/.well-known/openid-configuration`,
            () => new HttpResponse(null, { status: 404 }),
          ),
        ),
      { status: 502, code: "DEPENDENCY_UNAVAILABLE", retryAfter: null },
    ],
    [
      "時間切れ",
      () =>
        vi
          .spyOn(globalThis, "fetch")
          .mockRejectedValue(new DOMException("The operation timed out.", "TimeoutError")),
      { status: 504, code: "DEPENDENCY_UNAVAILABLE", retryAfter: null },
    ],
    [
      "クライアントの認証の拒否",
      () =>
        outboundNetwork.use(
          http.all(fakeA.resolveEndpoint, () => new HttpResponse(null, { status: 403 })),
        ),
      { status: 503, code: "ACCOUNTS_CLIENT_UNAUTHORIZED", retryAfter: null },
    ],
  ])("照合で%sの失敗なら、その状態とコードで拒否する", async (_, fail, expected) => {
    const { browser, criterionId } = await setUp();
    fail();

    const response = await preview(browser, {
      evaluationCriterionId: criterionId,
      entries: [entryOf(urlRecipient("https://github.com/alice"))],
    });

    expect(response.headers.get("Retry-After")).toBe(expected.retryAfter);
    expect(await problemOf(response)).toMatchObject({
      status: expected.status,
      code: expected.code,
    });
  });

  it("受取人の自動分配で渡る額を返さず、何も書かない", async () => {
    const { browser, userId, criterionId, connectionA } = await setUp();
    const [r, c] = [
      await insertLinkedUser(connectionA, "a-r"),
      await insertLinkedUser(connectionA, "a-c"),
    ];
    await insertPointAccount({
      userId: r,
      evaluationCriterionId: criterionId,
      evaluationTotal: "50",
    });
    await insertPointAccount({
      userId: c,
      evaluationCriterionId: criterionId,
      evaluationTotal: "50",
    });
    await registerSetting(r, "40", criterionId, userId);
    resolveWith(fakeA, {
      "url:https://github.com/r": "a-r",
      "url:https://github.com/c": "a-c",
      "url:https://github.com/unlinked": "a-unlinked",
    });
    const before = await countRows(criterionId);

    const { entries, validationHash } = await previewData(browser, {
      evaluationCriterionId: criterionId,
      entries: [
        entryOf(urlRecipient("https://github.com/c")),
        entryOf(urlRecipient("https://github.com/r")),
        entryOf(urlRecipient("https://github.com/r"), { amount: "0" }),
        entryOf(urlRecipient("https://github.com/unlinked")),
      ],
    });

    expect(entries).toEqual([
      expect.objectContaining({ receiptStatus: "RECEIVED" }),
      expect.objectContaining({ receiptStatus: "RECEIVED" }),
      expect.objectContaining({ amount: "0" }),
      expect.objectContaining({ receiptStatus: "UNCLAIMED" }),
    ]);
    for (const entry of entries) expect(entry).not.toHaveProperty("distributedAmount");
    expect(validationHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await countRows(criterionId)).toEqual(before);
  });

  it("分配を始める件があっても、自動分配の設定と重みを読まず、D1の呼び出しを増やさない", async () => {
    const counting = createCountingWorker();
    const { browser, userId, criterionId, connectionA } = await setUp({ worker: counting.worker });
    const r = await insertLinkedUser(connectionA, "a-r");
    await registerSetting(r, "40", criterionId, userId);
    resolveWith(fakeA, { "url:https://github.com/r": "a-r" });
    const bodyOf = (amount: string) => ({
      evaluationCriterionId: criterionId,
      entries: [entryOf(urlRecipient("https://github.com/r"), { amount })],
    });

    await previewData(browser, bodyOf("0"));
    const withoutDistribution = counting.lastCallCount();
    await previewData(browser, bodyOf("100"));

    expect(counting.lastCallCount()).toBe(withoutDistribution);
  });

  it("額を正規化し、評価対象月と評価日時を、入力の形に合わせて返す", async () => {
    const { browser, criterionId } = await setUp({ minimumUnits: ["0.5"] });
    const recipient = urlRecipient("https://github.com/alice");

    const { entries } = await previewData(browser, {
      evaluationCriterionId: criterionId,
      entries: [
        entryOf(recipient, { amount: "100.50", evaluationAt: "2026-09" }),
        entryOf(recipient, { evaluationAt: "2026-02-28" }),
        entryOf(recipient, { evaluationAt: "2026-12-31T23:59:59.123Z" }),
      ],
    });

    expect(
      entries.map(({ amount, evaluationMonth, evaluationAt }) => ({
        amount,
        evaluationMonth,
        evaluationAt,
      })),
    ).toEqual([
      { amount: "100.5", evaluationMonth: "2026-09", evaluationAt: null },
      { amount: "100", evaluationMonth: "2026-02", evaluationAt: "2026-02-28" },
      { amount: "100", evaluationMonth: "2026-12", evaluationAt: "2026-12-31T23:59:59.123Z" },
    ]);
  });
});

/**
 * 登録を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1direct-evaluations
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
describe("直接評価の登録", () => {
  it("`Idempotency-Key`がなければ400で拒否する", async () => {
    const { browser, criterionId } = await setUp();

    const response = await sendJson(browser, "POST", COMMIT_PATH, {
      evaluationCriterionId: criterionId,
      entries: [entryOf(urlRecipient("https://github.com/alice"))],
      validationHash: "0".repeat(64),
    });

    expect(await problemOf(response)).toMatchObject({
      status: 400,
      code: "IDEMPOTENCY_KEY_REQUIRED",
    });
  });

  it("確認の後に照合の結果が変わったら、409で拒否し、何も確定しない", async () => {
    const { browser, criterionId, connectionA } = await setUp();
    resolveWith(fakeA, { "url:https://github.com/alice": "a-alice" });
    const body = {
      evaluationCriterionId: criterionId,
      entries: [entryOf(urlRecipient("https://github.com/alice"))],
    };
    const { validationHash } = await previewData(browser, body);
    await insertLinkedUser(connectionA, "a-alice");

    const response = await commit(browser, { ...body, validationHash }, crypto.randomUUID());

    expect(await problemOf(response)).toMatchObject({ status: 409, code: "CONFIRMATION_CHANGED" });
    expect(await directEvaluationRows(criterionId)).toEqual([]);
  });

  it("各件の入力・照合・受領の情報を初回行へ保存し、即時受領の本人の口座へ反映して、監査ログへ件数を記録する", async () => {
    const { browser, userId, criterionId, connectionA } = await setUp();
    const r = await insertLinkedUser(connectionA, "a-r");
    resolveWith(fakeA, {
      "accounts_user:a-r": "a-r",
      "url:https://github.com/unlinked": "a-unlinked",
    });
    const audits = captureAudits();
    const idempotencyKey = crypto.randomUUID();

    const response = await previewAndCommit(
      browser,
      {
        evaluationCriterionId: criterionId,
        entries: [
          entryOf(
            { type: "ACCOUNTS_USER", accountsOrigin: `${ORIGIN_A}:443`, accountsUserId: "a-r" },
            { amount: "0", evaluationAt: "2026-09-15", memo: "メモ" },
          ),
          entryOf(urlRecipient("https://GitHub.com/unlinked", "https://github.com/unlinked"), {
            amount: "20",
          }),
          entryOf(
            { type: "PROVIDER_USERNAME", provider: "github", providerUsername: "Nobody" },
            { amount: "-5", evaluationAt: "2026-08-31T00:00:00Z" },
          ),
          entryOf(
            { type: "ACCOUNTS_USER", accountsOrigin: ORIGIN_A, accountsUserId: "a-r" },
            { amount: "-3" },
          ),
        ],
      },
      idempotencyKey,
    );

    expect(response.status).toBe(201);
    const { data } = await response.json<{ data: CommitData }>();
    const rows = await directEvaluationRows(criterionId);
    expect(data).toEqual({
      evaluationCriterionId: criterionId,
      entries: [
        {
          firstLedgerEntryId: rows[0]!.id,
          recipient: {
            type: "ACCOUNTS_USER",
            accountsOrigin: `${ORIGIN_A}:443`,
            accountsUserId: "a-r",
          },
          amount: "0",
          evaluationMonth: "2026-09",
          evaluationAt: "2026-09-15",
          memo: "メモ",
          recipientResolution: {
            result: "MATCHED",
            accountsOrigin: ORIGIN_A,
            accountsUserId: "a-r",
          },
          receiptStatus: "RECEIVED",
        },
        expect.objectContaining({
          firstLedgerEntryId: rows[1]!.id,
          amount: "20",
          memo: null,
          recipientResolution: {
            result: "MATCHED",
            accountsOrigin: ORIGIN_A,
            accountsUserId: "a-unlinked",
          },
          receiptStatus: "UNCLAIMED",
        }),
        expect.objectContaining({
          firstLedgerEntryId: rows[2]!.id,
          evaluationMonth: "2026-08",
          evaluationAt: "2026-08-31T00:00:00Z",
          recipientResolution: { result: "NO_MATCH", accountsOrigin: null, accountsUserId: null },
          receiptStatus: "UNCLAIMED",
        }),
        expect.objectContaining({ firstLedgerEntryId: rows[3]!.id, amount: "-3" }),
      ],
      completion: "COMPLETED",
    });
    const [received, unclaimed, noMatch] = rows;
    const requestId = response.headers.get("X-Request-Id");
    expect(received).toMatchObject({
      delta_amount: "0",
      affects_evaluation_total: 1,
      evaluation_month: "2026-09",
      evaluation_at: "2026-09-15",
      origin_ledger_entry_id: received!.id,
      target_ledger_entry_id: received!.id,
      recipient_key: `USER:${r}`,
      user_id: r,
      received_at: received!.created_at,
      recipient_type: "ACCOUNTS_USER",
      recipient_accounts_origin: ORIGIN_A,
      recipient_accounts_user_id: "a-r",
      resolution_result: "MATCHED",
      resolved_accounts_origin: ORIGIN_A,
      resolved_accounts_user_id: "a-r",
      receipt_accounts_origin: null,
      actor_user_id: userId,
      request_id: requestId,
      idempotency_key: idempotencyKey,
      input_row_number: 1,
      memo: "メモ",
      monthly_evaluation_setting_version_id: null,
    });
    expect(received!.resolved_at).toEqual(expect.any(Number));
    expect(unclaimed).toMatchObject({
      delta_amount: "20",
      evaluation_at: null,
      recipient_key: 'URL:["https://github.com/unlinked"]',
      user_id: null,
      received_at: null,
      recipient_type: "URL",
      recipient_profile_urls: '["https://GitHub.com/unlinked","https://github.com/unlinked"]',
      resolution_result: "MATCHED",
      resolved_accounts_user_id: "a-unlinked",
      input_row_number: 2,
      memo: null,
    });
    expect(noMatch).toMatchObject({
      delta_amount: "-5",
      recipient_key: 'PROVIDER_USERNAME:["github","nobody"]',
      recipient_provider: "github",
      recipient_provider_username: "Nobody",
      resolution_result: "NO_MATCH",
      resolved_accounts_origin: null,
      resolved_accounts_user_id: null,
      input_row_number: 3,
    });
    expect(await accountOf(r, criterionId)).toEqual({ balance: "-3", evaluation_total: "-3" });
    expect(await storedResultOf(userId, idempotencyKey)).toMatchObject({
      follow_up_pending: 0,
      input_pending: 0,
      expires_at: expect.any(Number),
    });
    expect(audits()).toEqual([
      expect.objectContaining({
        operation: "createDirectEvaluation",
        outcome: "SUCCESS",
        code: "OK",
        affectedCount: 4,
      }),
    ]);
  });

  it("正の即時受領の評価は、同じ要求の中で分配してから次の件を確定する", async () => {
    const { browser, userId, criterionId, connectionA } = await setUp();
    const x = await insertEvaluationCriterion({ updatedByUserId: userId });
    const [r, c] = [await insertLinkedUser(connectionA, "a-r"), await insertUser()];
    await insertPointAccount({ userId: c, evaluationCriterionId: x, evaluationTotal: "40" });
    await registerSetting(r, "30", x, userId);
    resolveWith(fakeA, { "url:https://github.com/r": "a-r" });

    const response = await previewAndCommit(browser, {
      evaluationCriterionId: criterionId,
      entries: [
        entryOf(urlRecipient("https://github.com/r")),
        entryOf(urlRecipient("https://github.com/unlinked"), { amount: "7" }),
        entryOf(urlRecipient("https://github.com/r"), { amount: "10" }),
      ],
    });

    expect(response.status).toBe(201);
    expect((await response.json<{ data: CommitData }>()).data.completion).toBe("COMPLETED");
    expect(await creditsOf(criterionId)).toEqual([
      { user_id: c, delta_amount: "30" },
      { user_id: c, delta_amount: "3" },
    ]);
    expect(await accountOf(r, criterionId)).toEqual({ balance: "77", evaluation_total: "110" });
    expect(await accountOf(c, criterionId)).toEqual({ balance: "33", evaluation_total: "33" });
    expect(await followUpCount()).toBe(0);
    // 履歴のIDは作った順に増えるため、1件目の分配の受取の行は3件目の初回行より小さい。
    const firstCredit = await env.DB.prepare(
      "SELECT id FROM point_ledger_entry WHERE evaluation_criterion_id = ? AND entry_type = 'DISTRIBUTION_CREDIT' AND delta_amount = '30'",
    )
      .bind(criterionId)
      .first<{ id: string }>();
    const thirdEntry = (await directEvaluationRows(criterionId))[2]!;
    expect(firstCredit!.id < String(thirdEntry.id)).toBe(true);
  });

  it("自動分配の設定のない本人への正の即時受領の評価は、続きを登録せずに確定と同じbatchで結果を完了にする", async () => {
    const { browser, userId, criterionId, connectionA } = await setUp();
    await insertLinkedUser(connectionA, "a-r");
    resolveWith(fakeA, { "url:https://github.com/r": "a-r" });
    const idempotencyKey = crypto.randomUUID();
    // 評価を確定した直後に、要求のD1の呼び出しの予算を使い切ったことにする。
    vi.spyOn(D1DirectEvaluationRepository.prototype, "commitUnit").mockImplementationOnce(
      async function (this: D1DirectEvaluationRepository, ...args) {
        // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
        const outcome = await this.commitUnit(...args);
        vi.spyOn(CountingD1Database.prototype, "callCount", "get").mockReturnValue(
          D1_CALL_LIMIT_PER_WORKER_INVOCATION,
        );
        return outcome;
      },
    );

    const response = await previewAndCommit(
      browser,
      {
        evaluationCriterionId: criterionId,
        entries: [entryOf(urlRecipient("https://github.com/r"))],
      },
      idempotencyKey,
    );

    expect(response.status).toBe(201);
    expect((await response.json<{ data: CommitData }>()).data.completion).toBe("COMPLETED");
    expect(await followUpCount()).toBe(0);
    expect(await storedResultOf(userId, idempotencyKey)).toMatchObject({
      follow_up_pending: 0,
      input_pending: 0,
      expires_at: expect.any(Number),
    });
  });

  it("正の即時受領の後に分配しない件が上限まで続いても、1回の登録で全件を確定する", async () => {
    const { browser, criterionId, connectionA } = await setUp();
    await insertLinkedUser(connectionA, "a-r");
    resolveWith(fakeA, { "url:https://github.com/r": "a-r" });

    const response = await previewAndCommit(browser, {
      evaluationCriterionId: criterionId,
      entries: [
        entryOf(urlRecipient("https://github.com/r")),
        ...Array.from({ length: 99 }, (_, index) =>
          entryOf(urlRecipient(`https://github.com/unlinked-${index}`)),
        ),
      ],
    });

    expect(response.status).toBe(201);
    const data = (await response.json<{ data: CommitData }>()).data;
    expect(data.completion).toBe("COMPLETED");
    expect(data.entries).toHaveLength(100);
    expect((await directEvaluationRows(criterionId)).map((row) => row.input_row_number)).toEqual(
      Array.from({ length: 100 }, (_, index) => index + 1),
    );
  });

  it("同じ内容の再送は保存した結果を返して行と監査ログを増やさず、内容が違えば409で拒否する", async () => {
    const { browser, criterionId } = await setUp();
    const body = {
      evaluationCriterionId: criterionId,
      entries: [entryOf(urlRecipient("https://github.com/alice"))],
    };
    const { validationHash } = await previewData(browser, body);
    const idempotencyKey = crypto.randomUUID();
    const first = await commit(browser, { ...body, validationHash }, idempotencyKey);
    const firstData = await first.json<{ data: CommitData }>();
    const audits = captureAudits();

    const resent = await commit(browser, { ...body, validationHash }, idempotencyKey);
    const changed = await commit(
      browser,
      {
        ...body,
        entries: [entryOf(urlRecipient("https://github.com/alice"), { memo: "x" })],
        validationHash,
      },
      idempotencyKey,
    );

    expect(resent.status).toBe(201);
    expect((await resent.json<{ data: CommitData }>()).data).toEqual(firstData.data);
    expect(await problemOf(changed)).toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_REUSED" });
    expect(await directEvaluationRows(criterionId)).toHaveLength(1);
    expect(audits().filter(({ outcome }) => outcome === "SUCCESS")).toEqual([]);
  });

  it("保存した結果の期限が切れた後に同じキーの入力の行が残っていれば、409で拒否する", async () => {
    const { browser, userId, criterionId } = await setUp();
    const body = {
      evaluationCriterionId: criterionId,
      entries: [entryOf(urlRecipient("https://github.com/alice"))],
    };
    const idempotencyKey = crypto.randomUUID();
    const { validationHash } = await previewData(browser, body);
    expect((await commit(browser, { ...body, validationHash }, idempotencyKey)).status).toBe(201);
    await env.DB.prepare(
      "UPDATE idempotency_result SET expires_at = 1 WHERE user_id = ? AND idempotency_key = ?",
    )
      .bind(userId, idempotencyKey)
      .run();

    const response = await commit(browser, { ...body, validationHash }, idempotencyKey);

    expect(await problemOf(response)).toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_KEY_REUSED",
    });
    expect(await directEvaluationRows(criterionId)).toHaveLength(1);
  });

  describe("1回の実行に収まらない登録", () => {
    /**
     * 分配する本人への正の評価8件の登録を確定する。
     */
    async function startLargeCommit() {
      const scenario = await setUp();
      const { userId, criterionId, connectionA } = scenario;
      const x = await insertEvaluationCriterion({ updatedByUserId: userId });
      const [r, c] = [await insertLinkedUser(connectionA, "a-r"), await insertUser()];
      await insertPointAccount({ userId: c, evaluationCriterionId: x, evaluationTotal: "40" });
      await registerSetting(r, "30", x, userId);
      resolveWith(fakeA, { "url:https://github.com/r": "a-r" });
      const body = {
        evaluationCriterionId: criterionId,
        entries: Array.from({ length: 8 }, () =>
          entryOf(urlRecipient("https://github.com/r"), { amount: "10" }),
        ),
      };
      const { validationHash } = await previewData(scenario.browser, body);
      const idempotencyKey = crypto.randomUUID();
      const send = () => commit(scenario.browser, { ...body, validationHash }, idempotencyKey);
      const first = await send();
      return { ...scenario, r, c, idempotencyKey, send, first };
    }

    it("途中まで確定して未完了を返し、同じキーの再送で残りの件を確定する", async () => {
      const { criterionId, c, send, first } = await startLargeCommit();

      expect(first.status).toBe(201);
      const firstData = (await first.json<{ data: CommitData }>()).data;
      expect(firstData.completion).toBe("INCOMPLETE");
      expect(firstData.entries.length).toBeGreaterThan(0);
      expect(firstData.entries.length).toBeLessThan(8);

      let data = firstData;
      for (let attempt = 0; attempt < 8 && data.completion === "INCOMPLETE"; attempt += 1) {
        const resent = await send();
        expect(resent.status).toBe(201);
        data = (await resent.json<{ data: CommitData }>()).data;
      }

      expect(data.completion).toBe("COMPLETED");
      expect(data.entries.slice(0, firstData.entries.length)).toEqual(firstData.entries);
      const rows = await directEvaluationRows(criterionId);
      expect(data.entries.map(({ firstLedgerEntryId }) => firstLedgerEntryId)).toEqual(
        rows.map(({ id }) => id),
      );
      expect(rows.map(({ input_row_number }) => input_row_number)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8,
      ]);
      expect(await creditsOf(criterionId)).toEqual(
        Array.from({ length: 8 }, () => ({ user_id: c, delta_amount: "3" })),
      );
    });

    it("1回の要求で、PointsのD1の呼び出しを1回の実行の上限の40回までに収める", async () => {
      // Better AuthはD1のbatchを使わないため、batchを呼んだD1は要求ごとのPointsのD1になる。
      const batch = vi.spyOn(CountingD1Database.prototype, "batch");

      const { first } = await startLargeCommit();

      expect(first.status).toBe(201);
      const countedDatabases = new Set(batch.mock.contexts as CountingD1Database[]);
      expect(countedDatabases.size).toBeGreaterThan(0);
      for (const database of countedDatabases) {
        expect(database.callCount).toBeLessThanOrEqual(40);
      }
    });

    it("2つ目以降の単位の確定の想定外の失敗は、確定済みの分までを未完了で返し、再送で残りを確定する", async () => {
      const { browser, userId, criterionId, connectionA } = await setUp();
      const x = await insertEvaluationCriterion({ updatedByUserId: userId });
      const [r, c] = [await insertLinkedUser(connectionA, "a-r"), await insertUser()];
      await insertPointAccount({ userId: c, evaluationCriterionId: x, evaluationTotal: "40" });
      // 自動分配の設定のある本人への正の評価は、1件で単位を閉じる。
      await registerSetting(r, "30", x, userId);
      resolveWith(fakeA, { "url:https://github.com/r": "a-r" });
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const body = {
        evaluationCriterionId: criterionId,
        entries: [
          entryOf(urlRecipient("https://github.com/r")),
          entryOf(urlRecipient("https://github.com/r"), { amount: "10" }),
        ],
      };
      const { validationHash } = await previewData(browser, body);
      const idempotencyKey = crypto.randomUUID();

      // 2件目の初回行の挿入だけを、D1の失敗にする。
      await env.DB.prepare(
        `CREATE TRIGGER fail_second_direct_evaluation BEFORE INSERT ON point_ledger_entry
        WHEN NEW.entry_type = 'DIRECT_EVALUATION' AND NEW.input_row_number = 2
        BEGIN SELECT RAISE(ABORT, 'injected failure'); END`,
      ).run();
      const first = await commit(browser, { ...body, validationHash }, idempotencyKey);
      await env.DB.prepare("DROP TRIGGER fail_second_direct_evaluation").run();

      expect(first.status).toBe(201);
      const firstData = (await first.json<{ data: CommitData }>()).data;
      expect(firstData).toMatchObject({ completion: "INCOMPLETE" });
      expect(firstData.entries).toHaveLength(1);
      expect(errors.mock.calls.flat()).toContainEqual(
        expect.objectContaining({ event: "DIRECT_EVALUATION_UNIT_FAILED", code: "INTERNAL_ERROR" }),
      );

      const resent = await commit(browser, { ...body, validationHash }, idempotencyKey);

      expect(resent.status).toBe(201);
      const resentData = (await resent.json<{ data: CommitData }>()).data;
      expect(resentData.completion).toBe("COMPLETED");
      expect(resentData.entries.slice(0, 1)).toEqual(firstData.entries);
      expect((await directEvaluationRows(criterionId)).map((row) => row.input_row_number)).toEqual([
        1, 2,
      ]);
    });

    it("再送で残りの件の確認が変わったら、409に確定済みの最後の件の番号を含め、確定済みの件を保つ", async () => {
      const { criterionId, send, first } = await startLargeCommit();
      const committed = (await first.json<{ data: CommitData }>()).data.entries.length;
      resolveWith(fakeA, {});

      const response = await send();

      expect(await response.json()).toMatchObject({
        status: 409,
        code: "CONFIRMATION_CHANGED",
        lastCompletedEntry: committed,
      });
      expect(await directEvaluationRows(criterionId)).toHaveLength(committed);
    });

    it("最初の要求の2つ目の単位が金額の上限を超えたら、422に確定済みの最後の件の番号を含める", async () => {
      const { browser, userId, criterionId, connectionA } = await setUp();
      const x = await insertEvaluationCriterion({ updatedByUserId: userId });
      const r = await insertLinkedUser(connectionA, "a-r");
      // 自動分配の設定のある本人への正の評価は、1件で単位を閉じる。
      await registerSetting(r, "30", x, userId);
      resolveWith(fakeA, { "url:https://github.com/r": "a-r" });
      // 1つ目の単位を確定した直後に、受取人の口座を金額の上限にする。
      vi.spyOn(D1DirectEvaluationRepository.prototype, "commitUnit").mockImplementationOnce(
        async function (this: D1DirectEvaluationRepository, ...args) {
          // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
          const outcome = await this.commitUnit(...args);
          const max = "9".repeat(30);
          await env.DB.prepare(
            "UPDATE point_account SET balance = ?, evaluation_total = ? WHERE user_id = ? AND evaluation_criterion_id = ?",
          )
            .bind(max, max, r, criterionId)
            .run();
          return outcome;
        },
      );

      const response = await previewAndCommit(browser, {
        evaluationCriterionId: criterionId,
        entries: [
          entryOf(urlRecipient("https://github.com/r")),
          entryOf(urlRecipient("https://github.com/r")),
        ],
      });

      expect(await response.json()).toMatchObject({
        status: 422,
        code: "VALIDATION_FAILED",
        errors: [{ field: "entries.1.amount", code: "AMOUNT_OUT_OF_RANGE" }],
        lastCompletedEntry: 1,
      });
      expect(await directEvaluationRows(criterionId)).toHaveLength(1);
    });

    it("日次Cronは続きの分配を終えても、本文に残りの件があれば未完了のままにする", async () => {
      const { userId, idempotencyKey, send, first } = await startLargeCommit();
      const committed = (await first.json<{ data: CommitData }>()).data.entries.length;

      await worker.scheduled(createScheduledController({ scheduledTime: Date.now() }), env);

      const stored = await storedResultOf(userId, idempotencyKey);
      expect(stored).toMatchObject({ follow_up_pending: 0, input_pending: 1, expires_at: null });
      expect(JSON.parse(stored!.result_body)).toMatchObject({ completion: "INCOMPLETE" });
      expect(JSON.parse(stored!.result_body).entries).toHaveLength(committed);
      const resent = (await (await send()).json<{ data: CommitData }>()).data;
      expect(resent.entries.length).toBeGreaterThan(committed);
    });

    it("再送の前に管理権限を外されたら403で拒否し、確定済みの件と結果を保つ", async () => {
      const { userId, criterionId, idempotencyKey, send } = await startLargeCommit();
      await worker.scheduled(createScheduledController({ scheduledTime: Date.now() }), env);
      const stored = await storedResultOf(userId, idempotencyKey);
      const rows = await directEvaluationRows(criterionId);
      await env.DB.prepare("DELETE FROM member WHERE user_id = ?").bind(userId).run();

      const response = await send();

      expect(await problemOf(response)).toMatchObject({ status: 403, code: "PERMISSION_DENIED" });
      expect(await storedResultOf(userId, idempotencyKey)).toEqual(stored);
      expect(await directEvaluationRows(criterionId)).toEqual(rows);
    });
  });
});

// --------------------------------------------------

/**
 * 直接評価の結果を、即時受領の本人と分配先へ通知し、本人未確定の宛先には通知しないことを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 */
describe("直接評価の結果の通知", () => {
  it("即時受領の本人と分配先へ、要求の全件と分配を合算した1件ずつを通知し、評価した本人には通知しない", async () => {
    const { browser, userId, criterionId, connectionA } = await setUp();
    const x = await insertEvaluationCriterion({ updatedByUserId: userId });
    const [r, c] = [await insertLinkedUser(connectionA, "a-r"), await insertUser()];
    await insertPointAccount({ userId: c, evaluationCriterionId: x, evaluationTotal: "40" });
    await registerSetting(r, "30", x, userId);
    resolveWith(fakeA, { "url:https://github.com/r": "a-r" });

    const response = await previewAndCommit(browser, {
      evaluationCriterionId: criterionId,
      entries: [
        entryOf(urlRecipient("https://github.com/r")),
        entryOf(urlRecipient("https://github.com/unlinked"), { amount: "7" }),
        entryOf(urlRecipient("https://github.com/r"), { amount: "10" }),
      ],
    });

    expect(response.status).toBe(201);
    expect(await pointResultsOf(r)).toEqual([
      { operation: "DIRECT_EVALUATION", amounts: { [criterionId]: "77" } },
    ]);
    expect(await pointResultsOf(c)).toEqual([
      { operation: "DIRECT_EVALUATION", amounts: { [criterionId]: "33" } },
    ]);
    expect(await notificationsOf(userId)).toEqual([]);
  });
});

/**
 * 評価軸の評価対象月を、代用評価の月別設定のバージョンにする。
 */
async function insertSubstitutionMonth(
  criterionId: string,
  evaluationMonth: string,
  actorId: string,
): Promise<void> {
  const sourceId = await insertEvaluationCriterion({ updatedByUserId: actorId });
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO monthly_evaluation_setting (target_evaluation_criterion_id, evaluation_month, version, created_at, updated_at)
      VALUES (?, ?, 1, 0, 0)`,
    ).bind(criterionId, evaluationMonth),
    env.DB.prepare(
      `INSERT INTO monthly_evaluation_setting_version
        (id, target_evaluation_criterion_id, evaluation_month, evaluation_mode, source_evaluation_criterion_id,
         coefficient, actor_user_id, request_id, idempotency_key, effective_at, confirmation_hash)
      VALUES (?, ?, ?, 'SUBSTITUTION', ?, '1', ?, 'req_test', ?, 0, '')`,
    ).bind(
      createPrefixedId("mesver"),
      criterionId,
      evaluationMonth,
      sourceId,
      actorId,
      crypto.randomUUID(),
    ),
  ]);
}

/**
 * 評価軸の行と、全体の口座・冪等性の結果・続きの行の数をD1から数える。
 */
async function countRows(criterionId: string) {
  const [ledger, accounts, results, followUps] = await env.DB.batch<{ count: number }>([
    env.DB.prepare(
      "SELECT count(*) AS count FROM point_ledger_entry WHERE evaluation_criterion_id = ?",
    ).bind(criterionId),
    env.DB.prepare("SELECT count(*) AS count FROM point_account"),
    env.DB.prepare("SELECT count(*) AS count FROM idempotency_result"),
    env.DB.prepare("SELECT count(*) AS count FROM ledger_follow_up"),
  ]);
  return [ledger, accounts, results, followUps].map((result) => result!.results[0]!.count);
}

/**
 * 続きの行の数をD1から数える。
 */
async function followUpCount(): Promise<number> {
  const row = await env.DB.prepare("SELECT count(*) AS count FROM ledger_follow_up").first<{
    count: number;
  }>();
  return row!.count;
}
