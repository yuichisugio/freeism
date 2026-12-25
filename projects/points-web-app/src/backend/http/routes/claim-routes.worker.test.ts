import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { recipientKeyOf } from "../../domain/distribution/recipient-key";
import { normalizeProfileUrl } from "../../domain/recipients/profile-url";
import {
  insertAccountsLink,
  insertActiveConnection,
} from "../../test/support/accounts-connections";
import {
  accountOf,
  clearLogEntries,
  registerEvaluation,
  registerSetting,
  runCron,
} from "../../test/support/corrections";
import { insertEvaluationCriterion, sendJson } from "../../test/support/evaluation-criteria";
import { createFakeAccounts, type FakeAccounts } from "../../test/support/fake-accounts";
import {
  M1,
  M2,
  closeOpenCorrectionTriggers,
} from "../../test/support/monthly-evaluation-settings";
import { pointResultsOf } from "../../test/support/notifications";
import { signInAsClosedUser, signInAsNewUser } from "../../test/support/oauth-login";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertUser } from "../../test/support/user-rows";

const ORIGIN_A = "https://accounts-a.example.com";
const ORIGIN_B = "https://accounts-b.example.com";
const PREVIEW_PATH = "/api/v1/me/claims/preview";
const COMMIT_PATH = "/api/v1/me/claims";

/**
 * 確認の応答の`data`。
 */
interface PreviewData {
  items: {
    firstLedgerEntryId: string;
    kind: "EVALUATION" | "DISTRIBUTION";
    evaluationCriterionId: string;
    evaluationMonth: string;
    currentAmount: string;
  }[];
  byEvaluationCriterion: Record<string, unknown>[];
  validationHash: string;
}

/**
 * 確定の応答の`data`。
 */
interface CommitData {
  claimedCount: number;
  byEvaluationCriterion: {
    evaluationCriterionId: string;
    claimAmount: string;
    positiveCount: number;
    negativeCount: number;
    totalCount: number;
    distributionDeltaAmount: string;
  }[];
  completion: "COMPLETED" | "INCOMPLETE";
}

/**
 * ログインした本人と、その本人のAccounts連携。
 */
interface Claimer {
  browser: TestBrowser;
  userId: string;
  linkId: string;
  accountsUserId: string;
}

let fakeA: FakeAccounts;
let fakeB: FakeAccounts;
let connectionA: string;
let evaluator: string;

// 掃き出しは全体の契機と続きを見るため、各テストを接続先・契機・続きのない状態から始める。
beforeEach(async () => {
  await closeOpenCorrectionTriggers();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM account WHERE provider_id LIKE 'accounts-%'"),
    env.DB.prepare("DELETE FROM accounts_connection"),
    env.DB.prepare("DELETE FROM ledger_follow_up"),
  ]);
  clearLogEntries();
  fakeA = createFakeAccounts(ORIGIN_A);
  fakeB = createFakeAccounts(ORIGIN_B);
  connectionA = await insertActiveConnection(fakeA);
  evaluator = await insertUser();
});

/**
 * 受取先キーの照合と、確認の内容を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#受領資格とaccounts一覧の照合
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meclaimspreview
 */
describe("受領の確認", () => {
  it("Provider固有ID・ユーザー名・AccountsユーザーID・URL候補のどれかが一致した未受領分を、対象月・登録日時・IDの順に返す", async () => {
    const claimer = await signInWithLink();
    const actor = await insertUser();
    const X = await insertEvaluationCriterion({ updatedByUserId: actor, name: "X軸" });
    const accountId = crypto.randomUUID();
    const username = `Alice${crypto.randomUUID().slice(0, 8)}`;
    const url = `https://github.com/${crypto.randomUUID()}`;
    const byAccount = await evaluate(X, M2, "10", providerAccountKey(accountId));
    const byUsername = await evaluate(X, M1, "-20", providerUsernameKey(username.toLowerCase()));
    const byAccountsUser = await evaluate(X, M2, "0", accountsUserKey(claimer.accountsUserId));
    // URL候補のどれか1つが一覧のURLと正規化して一致すれば対象にする。
    const byUrl = await evaluate(
      X,
      M1,
      "30",
      urlKey([`https://example.org/${crypto.randomUUID()}`, url]),
    );
    // 一覧にない宛先、未検証の外部アカウントのURL、ほかの接続先の同じユーザーIDは対象にしない。
    await evaluate(X, M1, "40", providerAccountKey(crypto.randomUUID()));
    const unverifiedUrl = `https://example.org/${crypto.randomUUID()}`;
    await evaluate(X, M1, "50", urlKey([unverifiedUrl]));
    await evaluate(
      X,
      M1,
      "60",
      recipientKeyOf({
        type: "ACCOUNTS_USER",
        accountsOrigin: ORIGIN_B,
        accountsUserId: claimer.accountsUserId,
      }),
    );
    fakeA.setExternalAccounts(claimer.accountsUserId, [
      externalAccount([
        { type: "provider_account", provider: "github", accountId },
        { type: "provider_username", provider: "github", username: username.toUpperCase() },
        { type: "url", url: `${url.replace("https://github.com", "HTTPS://GitHub.COM")}#profile` },
      ]),
      externalAccount([{ type: "url", url: unverifiedUrl }], "unverified"),
    ]);

    const response = await sendPreview(claimer);

    expect(response.status).toBe(200);
    const { data } = await response.json<{ data: PreviewData }>();
    expect(data.items).toEqual(
      [
        ...[byUsername, byUrl].map(({ id }) => ({ id, month: M1 })),
        ...[byAccount, byAccountsUser].map(({ id }) => ({ id, month: M2 })),
      ].map(({ id, month }, index) => ({
        firstLedgerEntryId: id,
        kind: "EVALUATION",
        evaluationCriterionId: X,
        evaluationMonth: month,
        currentAmount: ["-20", "30", "10", "0"][index],
      })),
    );
    // 同じ月は登録日時の順とする。
    expect(
      byUsername.createdAt < byUrl.createdAt && byAccount.createdAt < byAccountsUser.createdAt,
    ).toBe(true);
    expect(data.byEvaluationCriterion).toEqual([
      {
        evaluationCriterionId: X,
        evaluationCriterionName: "X軸",
        claimAmount: "20",
        positiveCount: 2,
        negativeCount: 1,
        totalCount: 4,
        balanceBefore: "0",
        balanceAfter: "20",
      },
    ]);
    expect(data.validationHash).toMatch(/^[0-9a-f]{64}$/);
    // 確認は一覧を保存せず、ポイントも変えない。
    expect(await savedListOf(claimer.linkId)).toEqual({
      external_accounts_json: null,
      external_accounts_fetched_at: null,
    });
    expect(await receivedAtOf(byAccount.id)).toBeNull();
  });

  it("代用評価へ切り替えた月の切替前の直接入力は対象にしない", async () => {
    const claimer = await signInWithLink();
    const actor = await insertUser();
    const [X, S] = await criteria(actor);
    const key = providerAccountKey(claimer.accountsUserId);
    await evaluate(X, M2, "10", key);
    const otherMonth = await evaluate(X, M1, "20", key);
    await insertSubstitutionVersion(actor, X, M2, S, Date.now() + 1);
    fakeA.setExternalAccounts(claimer.accountsUserId, [
      externalAccount([
        { type: "provider_account", provider: "github", accountId: claimer.accountsUserId },
      ]),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 5));

    const { data } = await (await sendPreview(claimer)).json<{ data: PreviewData }>();

    expect(data.items.map(({ firstLedgerEntryId }) => firstLedgerEntryId)).toEqual([otherMonth.id]);
  });

  it("本人の連携でない・Accounts連携でない連携は404、接続先が利用可能でなければ409、退会済みは403とする", async () => {
    const claimer = await signInWithLink();
    const other = await signInWithLink();
    const loginAccountId = await env.DB.prepare(
      "SELECT id FROM account WHERE user_id = ? AND provider_id = 'google'",
    )
      .bind(claimer.userId)
      .first<string>("id");

    for (const accountsLinkId of [other.linkId, loginAccountId!, "missing"]) {
      const response = await sendJson(claimer.browser, "QUERY", PREVIEW_PATH, { accountsLinkId });
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: "ACCOUNTS_LINK_NOT_FOUND" });
    }
    expect((await sendJson(claimer.browser, "QUERY", PREVIEW_PATH, {})).status).toBe(422);

    await env.DB.prepare(
      `UPDATE accounts_connection SET status = 'WITHDRAWN', signing_private_key_ciphertext = NULL,
        dpop_private_key_ciphertext = NULL WHERE id = ?`,
    )
      .bind(connectionA)
      .run();
    for (const response of [await sendPreview(claimer), await sendCommit(claimer)]) {
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "ACCOUNTS_CONNECTION_NOT_ACTIVE" });
    }

    const closed = await signInAsClosedUser();
    const response = await sendJson(closed.browser, "QUERY", PREVIEW_PATH, {
      accountsLinkId: "any",
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
  });

  it("一覧の取得に失敗したら依存の失敗を返す", async () => {
    const claimer = await signInWithLink();
    fakeA.failExternalAccounts(503);

    const response = await sendPreview(claimer);

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "DEPENDENCY_UNAVAILABLE" });
  });
});

/**
 * 受領の確定と、一覧の保存・帰属・後続の再分配を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1meclaims
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#受領の処理順と確定
 */
describe("受領の確定", () => {
  it("一覧を保存してから受領し、対象の全行を本人へ帰属させ、受領の列と口座を確定する", async () => {
    const claimer = await signInWithLink();
    const actor = await insertUser();
    const [X] = await criteria(actor);
    const accountId = crypto.randomUUID();
    const key = providerAccountKey(accountId);
    const positive = await evaluate(X, M2, "100", key);
    const negative = await evaluate(X, M2, "-50", key);
    const list = [externalAccount([{ type: "provider_account", provider: "github", accountId }])];
    fakeA.setExternalAccounts(claimer.accountsUserId, list);

    const response = await sendCommit(claimer);

    expect(response.status).toBe(201);
    expect((await response.json<{ data: CommitData }>()).data).toEqual({
      claimedCount: 2,
      byEvaluationCriterion: [
        {
          evaluationCriterionId: X,
          claimAmount: "50",
          positiveCount: 1,
          negativeCount: 1,
          totalCount: 2,
          distributionDeltaAmount: "0",
        },
      ],
      completion: "COMPLETED",
    });
    const saved = await savedListOf(claimer.linkId);
    expect(JSON.parse(saved!.external_accounts_json as string)).toEqual(list);
    expect(saved!.external_accounts_fetched_at).toEqual(expect.any(Number));
    expect(await accountOf(claimer.userId, X)).toEqual({ balance: "50", evaluation_total: "50" });
    const rows = await receiptColumnsOf([positive.id, negative.id]);
    expect(rows).toEqual([
      expect.objectContaining({
        id: positive.id,
        user_id: claimer.userId,
        receipt_representative_ledger_entry_id: positive.id,
        receipt_last_ledger_entry_id: positive.id,
        receipt_accounts_origin: ORIGIN_A,
        receipt_accounts_user_id: claimer.accountsUserId,
        receipt_request_id: expect.any(String),
        version: 2,
      }),
      expect.objectContaining({
        id: negative.id,
        user_id: claimer.userId,
        receipt_representative_ledger_entry_id: positive.id,
        receipt_accounts_origin: null,
        receipt_request_id: null,
        version: 2,
      }),
    ]);
    expect(rows[0]!.received_at).toEqual(rows[1]!.received_at);
    const trigger = await env.DB.prepare(
      "SELECT kind, reference_at, completed_at FROM correction_trigger WHERE receipt_ledger_entry_id = ?",
    )
      .bind(positive.id)
      .first();
    expect(trigger).toEqual({
      kind: "RECEIPT",
      reference_at: rows[0]!.received_at,
      completed_at: expect.any(Number),
    });
  });

  it("対象がなければ一覧を保存して、受領件数0の正常完了とする", async () => {
    const claimer = await signInWithLink();
    fakeA.setExternalAccounts(claimer.accountsUserId, []);

    const response = await sendCommit(claimer);

    expect(response.status).toBe(201);
    expect((await response.json<{ data: CommitData }>()).data).toEqual({
      claimedCount: 0,
      byEvaluationCriterion: [],
      completion: "COMPLETED",
    });
    expect(await savedListOf(claimer.linkId)).toEqual({
      external_accounts_json: "[]",
      external_accounts_fetched_at: expect.any(Number),
    });
  });

  it("確認の後に対象が変わったら409とし、保存した一覧は保つ", async () => {
    const { claimer, X, key } = await setUpClaim();
    const { data: preview } = await (await sendPreview(claimer)).json<{ data: PreviewData }>();
    await evaluate(X, M2, "5", key);

    const response = await sendCommit(claimer, { validationHash: preview.validationHash });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "CONFIRMATION_CHANGED" });
    expect((await savedListOf(claimer.linkId))!.external_accounts_fetched_at).toEqual(
      expect.any(Number),
    );
    expect(await accountOf(claimer.userId, X)).toBeNull();
  });

  it("一覧の取得に失敗したら、一覧も受領も保存しない", async () => {
    const { claimer, X, target } = await setUpClaim();
    fakeA.failExternalAccounts(429);

    const response = await sendCommit(claimer);

    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(await savedListOf(claimer.linkId)).toEqual({
      external_accounts_json: null,
      external_accounts_fetched_at: null,
    });
    expect(await receivedAtOf(target.id)).toBeNull();
    expect(await accountOf(claimer.userId, X)).toBeNull();
  });

  it("確認した対象が受領済みになった別のキーの再送は、二重に反映せず受領件数0とする", async () => {
    const { claimer, X } = await setUpClaim();
    const { data: preview } = await (await sendPreview(claimer)).json<{ data: PreviewData }>();
    const body = { validationHash: preview.validationHash };

    const first = await sendCommit(claimer, body);
    const second = await sendCommit(claimer, body);

    expect((await first.json<{ data: CommitData }>()).data.claimedCount).toBe(1);
    expect(second.status).toBe(201);
    expect((await second.json<{ data: CommitData }>()).data).toEqual({
      claimedCount: 0,
      byEvaluationCriterion: [],
      completion: "COMPLETED",
    });
    expect(await accountOf(claimer.userId, X)).toEqual({ balance: "10", evaluation_total: "10" });
  });

  it("受領した分配待ち額を元取引の時点の本人設定で再分配し、本人の増減を返す", async () => {
    const claimer = await signInWithLink();
    const actor = await insertUser();
    const [X, Y, PD] = await criteria(actor);
    const [A, E] = [await insertUser(), await insertUser()];
    const { key, identifier } = destination();
    await registerSetting(actor, A, [X], { fixedAmount: "10" });
    await evaluate(PD, M2, "1", `USER:${E}`);
    const xEvaluation = await evaluate(X, M2, "100", key);
    // 本人の再分配は、Xの評価の後、Yの元取引の前に有効にし、Yの分配待ち額だけを再分配する。
    await registerSetting(actor, claimer.userId, [PD], {
      percent: "50",
      effectiveAt: xEvaluation.createdAt + 1,
    });
    await evaluate(Y, M2, "100", `USER:${A}`);
    fakeA.setExternalAccounts(claimer.accountsUserId, [externalAccount([identifier])]);

    const results = await commitUntilCompleted(claimer);

    expect(results.at(-1)!.claimedCount).toBe(2);
    expect(amountsByCriterion(results.at(-1)!)).toEqual({
      [X]: { claimAmount: "100", distributionDeltaAmount: "0" },
      [Y]: { claimAmount: "10", distributionDeltaAmount: "-5" },
    });
    expect(await accountOf(claimer.userId, X)).toEqual({ balance: "100", evaluation_total: "100" });
    expect(await accountOf(claimer.userId, Y)).toEqual({ balance: "5", evaluation_total: "10" });
    expect(await accountOf(E, Y)).toEqual({ balance: "5", evaluation_total: "5" });
  });

  it("Bの二つの宛先＋100・−100を受領すると、B15・C15をB0・C30へ訂正する", async () => {
    const claimer = await signInWithLink();
    const actor = await insertUser();
    const [X, Y] = await criteria(actor);
    const [A, C] = [await insertUser(), await insertUser()];
    const [positive, negative] = [destination(), destination()];
    await registerSetting(actor, A, [X], { percent: "30" });
    await evaluate(X, M2, "100", positive.key);
    await evaluate(X, M2, "-100", negative.key);
    await evaluate(X, M2, "100", `USER:${C}`);
    await evaluate(Y, M2, "100", `USER:${A}`);
    fakeA.setExternalAccounts(claimer.accountsUserId, [
      externalAccount([positive.identifier, negative.identifier]),
    ]);

    const results = await commitUntilCompleted(claimer);

    expect(results.at(-1)!.claimedCount).toBe(3);
    expect(results.at(-1)!.byEvaluationCriterion).toMatchObject([
      {
        evaluationCriterionId: X,
        claimAmount: "0",
        positiveCount: 1,
        negativeCount: 1,
        totalCount: 2,
      },
      {
        evaluationCriterionId: Y,
        claimAmount: "15",
        positiveCount: 1,
        negativeCount: 0,
        totalCount: 1,
      },
    ]);
    expect(amountsByCriterion(results.at(-1)!)[Y]).toEqual({
      claimAmount: "15",
      distributionDeltaAmount: "-15",
    });
    expect(await accountOf(claimer.userId, Y)).toEqual({ balance: "0", evaluation_total: "0" });
    expect(await accountOf(C, Y)).toEqual({ balance: "30", evaluation_total: "30" });
    expect(await accountOf(claimer.userId, X)).toEqual({ balance: "0", evaluation_total: "0" });
  });
});

/**
 * 受領の結果と、受領の契機による訂正を、別々に通知することを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 */
describe("受領の結果の通知", () => {
  it("受領した額は受領として、受領の契機による訂正は訂正として、本人と訂正を受けた人へ別々に通知する", async () => {
    const claimer = await signInWithLink();
    const actor = await insertUser();
    const [X, Y] = await criteria(actor);
    const [A, C] = [await insertUser(), await insertUser()];
    const [positive, negative] = [destination(), destination()];
    await registerSetting(actor, A, [X], { percent: "30" });
    await evaluate(X, M2, "100", positive.key);
    await evaluate(X, M2, "-100", negative.key);
    await evaluate(X, M2, "100", `USER:${C}`);
    await evaluate(Y, M2, "100", `USER:${A}`);
    fakeA.setExternalAccounts(claimer.accountsUserId, [
      externalAccount([positive.identifier, negative.identifier]),
    ]);

    await commitUntilCompleted(claimer);

    // Xの受領額は＋100と−100で0のため、受領の通知に含めない。
    const claimerResults = await pointResultsOf(claimer.userId);
    expect(claimerResults).toHaveLength(2);
    expect(claimerResults).toEqual(
      expect.arrayContaining([
        { operation: "CLAIM", amounts: { [Y]: "15" } },
        { operation: "CORRECTION", amounts: { [Y]: "-15" } },
      ]),
    );
    expect(
      (await pointResultsOf(C)).filter((detail) => detail?.operation === "CORRECTION"),
    ).toEqual([{ operation: "CORRECTION", amounts: { [Y]: "15" } }]);
  });
});

/**
 * 同時の受領と、分割確定の続きを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
describe("受領の同時実行と続き", () => {
  it("同じ本人の2つの連携と、別々の本人が同じ宛先を同時に受領しても、二重に受領しない", async () => {
    const actor = await insertUser();
    const [X] = await criteria(actor);
    const { key, identifier } = destination();
    const targets = [await evaluate(X, M2, "10", key), await evaluate(X, M2, "20", key)];
    const claimer = await signInWithLink();
    const connectionB = await insertActiveConnection(fakeB);
    const secondLink = await linkOf(claimer, connectionB);
    const other = await signInWithLink();
    for (const [fake, user] of [
      [fakeA, claimer.accountsUserId],
      [fakeB, secondLink.accountsUserId],
      [fakeA, other.accountsUserId],
    ] as const) {
      fake.setExternalAccounts(user, [externalAccount([identifier])]);
    }

    const responses = await Promise.all([
      sendCommit(claimer),
      sendCommit(secondLink),
      sendCommit(other),
    ]);

    const counts = await Promise.all(
      responses.map(async (response) => {
        expect(response.status).toBe(201);
        return (await response.json<{ data: CommitData }>()).data.claimedCount;
      }),
    );
    expect(counts.toSorted((left, right) => left - right)).toEqual([0, 0, 2]);
    const owners = await receiptColumnsOf(targets.map(({ id }) => id));
    expect(new Set(owners.map(({ user_id }) => user_id)).size).toBe(1);
    const owner = owners[0]!.user_id as string;
    expect(await accountOf(owner, X)).toEqual({ balance: "30", evaluation_total: "30" });
  });

  it("未完了の続きは、同じキーの再送で一覧を取得し直さず、連携を解除した後も進める", async () => {
    const { claimer } = await setUpLongClaim();
    const idempotencyKey = crypto.randomUUID();

    const first = await sendCommit(claimer, {}, idempotencyKey);
    const firstData = (await first.json<{ data: CommitData }>()).data;
    expect(firstData).toMatchObject({ claimedCount: 21, completion: "INCOMPLETE" });
    await env.DB.prepare("DELETE FROM account WHERE id = ?").bind(claimer.linkId).run();

    const resends: CommitData[] = [];
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await sendCommit(claimer, {}, idempotencyKey);
      expect(response.status).toBe(201);
      resends.push((await response.json<{ data: CommitData }>()).data);
      if (resends.at(-1)!.completion === "COMPLETED") break;
    }

    expect(resends.at(-1)!.completion).toBe("COMPLETED");
    expect(resends.every(({ claimedCount }) => claimedCount === 21)).toBe(true);
    expect(fakeA.externalAccountsRequests).toHaveLength(1);
  });

  it("未完了を経て完了した再送は、そのキーで受領した件数・額と、続きで本人へ書いた増減の合計を返す", async () => {
    const { claimer, X, Y } = await setUpLongClaim();

    const results = await commitUntilCompleted(claimer);

    expect(results[0]!.completion).toBe("INCOMPLETE");
    // 受領の後の再分配・訂正は複数の応答にまたがり、本人の残高は受領額と増減の和になる。
    expect(results.at(-1)).toEqual({
      claimedCount: 21,
      byEvaluationCriterion: [
        {
          evaluationCriterionId: X,
          claimAmount: "100",
          positiveCount: 1,
          negativeCount: 0,
          totalCount: 1,
          distributionDeltaAmount: "-50",
        },
        {
          evaluationCriterionId: Y,
          claimAmount: "20",
          positiveCount: 20,
          negativeCount: 0,
          totalCount: 20,
          distributionDeltaAmount: "-20",
        },
      ],
      completion: "COMPLETED",
    });
    expect(await accountOf(claimer.userId, X)).toMatchObject({ balance: "50" });
    expect(await accountOf(claimer.userId, Y)).toMatchObject({ balance: "0" });
  });

  it("未完了の続きは、日次Cronでも完了まで進める", async () => {
    const { claimer, X, Y } = await setUpLongClaim();
    const idempotencyKey = crypto.randomUUID();
    const first = await sendCommit(claimer, {}, idempotencyKey);
    expect((await first.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");

    for (let attempt = 0; attempt < 10 && (await openReceiptTriggers()) > 0; attempt += 1) {
      await runCron();
    }

    expect(await openReceiptTriggers()).toBe(0);
    const resend = await sendCommit(claimer, {}, idempotencyKey);
    const resendData = (await resend.json<{ data: CommitData }>()).data;
    expect(resendData).toMatchObject({ claimedCount: 21, completion: "COMPLETED" });
    // 日次Cronが本人へ書いた増減も、再送の応答に含める。
    expect(amountsByCriterion(resendData)).toEqual({
      [X]: { claimAmount: "100", distributionDeltaAmount: "-50" },
      [Y]: { claimAmount: "20", distributionDeltaAmount: "-20" },
    });
  });

  it("1,001件の対象を、1回のbatchで受領する", async () => {
    const claimer = await signInWithLink();
    const actor = await insertUser();
    const [X] = await criteria(actor);
    const origin = await evaluate(X, M2, "1", `USER:${actor}`);
    const prefix = crypto.randomUUID();
    await insertUnclaimedCredits(X, origin.id, prefix, 1_001);
    fakeA.setExternalAccounts(claimer.accountsUserId, [
      externalAccount(
        Array.from({ length: 1_001 }, (_, index) => ({
          type: "provider_account" as const,
          provider: "github",
          accountId: `${prefix}-${index}`,
        })),
      ),
    ]);

    const response = await sendCommit(claimer);

    expect(response.status).toBe(201);
    expect((await response.json<{ data: CommitData }>()).data.claimedCount).toBe(1_001);
    const receipt = await env.DB.prepare(
      `SELECT count(*) AS count, count(DISTINCT received_at) AS times,
        count(DISTINCT receipt_representative_ledger_entry_id) AS representatives
      FROM point_ledger_entry WHERE id LIKE ?`,
    )
      .bind(`ledger_bulk-${prefix}-%`)
      .first();
    expect(receipt).toEqual({ count: 1_001, times: 1, representatives: 1 });
    expect(await accountOf(claimer.userId, X)).toEqual({
      balance: expect.any(String),
      evaluation_total: expect.any(String),
    });
  });
});

// --------------------------------------------------

/**
 * 新しい本人でログインし、接続先AのAccountsユーザーとの連携を入れる。
 */
async function signInWithLink(): Promise<Claimer> {
  const { browser, userId } = await signInAsNewUser();
  return linkOf({ browser, userId }, connectionA);
}

/**
 * 本人と、指定した接続先の新しいAccountsユーザーとの連携を入れる。
 */
async function linkOf(
  { browser, userId }: Pick<Claimer, "browser" | "userId">,
  connectionId: string,
): Promise<Claimer> {
  const accountsUserId = crypto.randomUUID();
  const linkId = await insertAccountsLink({ userId, connectionId, accountsUserId });
  return { browser, userId, linkId, accountsUserId };
}

/**
 * 評価軸を3つ作る。
 */
async function criteria(actor: string): Promise<[string, string, string]> {
  return [
    await insertEvaluationCriterion({ updatedByUserId: actor }),
    await insertEvaluationCriterion({ updatedByUserId: actor }),
    await insertEvaluationCriterion({ updatedByUserId: actor }),
  ];
}

/**
 * 本人の宛先1つへの評価10と、その宛先を検証済みにした一覧を用意する。
 */
async function setUpClaim() {
  const claimer = await signInWithLink();
  const actor = await insertUser();
  const [X] = await criteria(actor);
  const { key, identifier } = destination();
  const target = await evaluate(X, M2, "10", key);
  fakeA.setExternalAccounts(claimer.accountsUserId, [externalAccount([identifier])]);
  return { claimer, X: X, key, target };
}

/**
 * 続きが1回の要求の予算で終わらない受領を用意する。
 * Aさんは受け取ったYの20％をXの重みで配り、本人の宛先とCさんは同じXの評価を持つため、Yの20件の元取引が宛先へ1ずつ配る。
 * 本人は受け取った額の50％を、PDの評価を持つEさんへ配る。
 * 受領すると、Xの評価1件と分配待ち額20件を受け取り、契機は21の元取引を訂正する。
 */
async function setUpLongClaim() {
  const claimer = await signInWithLink();
  const actor = await insertUser();
  const [X, Y, PD] = await criteria(actor);
  const [A, C, E] = [await insertUser(), await insertUser(), await insertUser()];
  const { key, identifier } = destination();
  await registerSetting(actor, A, [X], { percent: "20" });
  await registerSetting(actor, claimer.userId, [PD], { percent: "50" });
  await evaluate(PD, M2, "1", `USER:${E}`);
  await evaluate(X, M2, "100", key);
  await evaluate(X, M2, "100", `USER:${C}`);
  for (let index = 0; index < 20; index += 1) await evaluate(Y, M2, "10", `USER:${A}`);
  fakeA.setExternalAccounts(claimer.accountsUserId, [externalAccount([identifier])]);
  return { claimer, X, Y };
}

/**
 * 軸`criterionId`・対象月の評価を、受取先キーの宛先へ登録して分配し、初回行のIDと確定日時を返す。
 */
async function evaluate(
  criterionId: string,
  evaluationMonth: string,
  amount: string,
  recipientKey: string,
): Promise<{ id: string; createdAt: number }> {
  const { id } = await registerEvaluation({
    criterionId,
    evaluationMonth,
    userId: evaluator,
    recipientKey,
    amount,
  });
  const createdAt = await env.DB.prepare("SELECT created_at FROM point_ledger_entry WHERE id = ?")
    .bind(id)
    .first<number>("created_at");
  return { id, createdAt: createdAt! };
}

/**
 * テストごとに別の、GitHubの固有IDの宛先の受取先キーと、一覧の識別子を作る。
 */
function destination() {
  const accountId = crypto.randomUUID();
  return {
    key: providerAccountKey(accountId),
    identifier: { type: "provider_account" as const, provider: "github", accountId },
  };
}

function providerAccountKey(providerAccountId: string): string {
  return recipientKeyOf({ type: "PROVIDER_ACCOUNT", provider: "github", providerAccountId });
}

function providerUsernameKey(providerUsername: string): string {
  return recipientKeyOf({ type: "PROVIDER_USERNAME", provider: "github", providerUsername });
}

function accountsUserKey(accountsUserId: string): string {
  return recipientKeyOf({ type: "ACCOUNTS_USER", accountsOrigin: ORIGIN_A, accountsUserId });
}

function urlKey(urls: string[]): string {
  return recipientKeyOf({ type: "URL", profileUrls: urls.map((url) => normalizeProfileUrl(url)!) });
}

/**
 * Accountsの一覧の外部アカウント1件を作る。
 */
function externalAccount(identifiers: unknown[], verificationStatus = "verified") {
  return {
    service: "github",
    displayName: null,
    identifiers,
    linkedAt: null,
    verificationStatus,
    verifications: [],
  };
}

/**
 * 本人の連携を指定して受領の確認を送る。
 */
function sendPreview(claimer: Claimer): Promise<Response> {
  return sendJson(claimer.browser, "QUERY", PREVIEW_PATH, { accountsLinkId: claimer.linkId });
}

/**
 * 本人の連携を指定して、受領の確定を送る。
 * キーを指定しなければ、毎回新しい`Idempotency-Key`を使う。
 */
function sendCommit(
  claimer: Claimer,
  body: { validationHash?: string } = {},
  idempotencyKey: string = crypto.randomUUID(),
): Promise<Response> {
  return sendJson(
    claimer.browser,
    "POST",
    COMMIT_PATH,
    { accountsLinkId: claimer.linkId, ...body },
    { "idempotency-key": idempotencyKey },
  );
}

/**
 * 受領を確定し、完了するまで（最大10回）同じキーで再送して、各応答の`data`を返す。
 */
async function commitUntilCompleted(claimer: Claimer): Promise<CommitData[]> {
  const idempotencyKey = crypto.randomUUID();
  const results: CommitData[] = [];
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const response = await sendCommit(claimer, {}, idempotencyKey);
    expect(response.status).toBe(201);
    results.push((await response.json<{ data: CommitData }>()).data);
    if (results.at(-1)!.completion === "COMPLETED") return results;
  }
  throw new Error("The claim did not complete.");
}

/**
 * 応答の評価軸別の受領額と本人の増減を、評価軸IDごとにまとめる。
 */
function amountsByCriterion({ byEvaluationCriterion }: CommitData) {
  return Object.fromEntries(
    byEvaluationCriterion.map(({ evaluationCriterionId, claimAmount, distributionDeltaAmount }) => [
      evaluationCriterionId,
      { claimAmount, distributionDeltaAmount },
    ]),
  );
}

/**
 * 連携の行に保存した一覧と取得日時を読む。
 */
function savedListOf(linkId: string) {
  return env.DB.prepare(
    "SELECT external_accounts_json, external_accounts_fetched_at FROM account WHERE id = ?",
  )
    .bind(linkId)
    .first();
}

/**
 * 初回行の受領日時を読む。
 */
function receivedAtOf(id: string) {
  return env.DB.prepare("SELECT received_at FROM point_ledger_entry WHERE id = ?")
    .bind(id)
    .first<number | null>("received_at");
}

/**
 * 初回行の本人と受領の列を、指定した順に読む。
 */
async function receiptColumnsOf(ids: string[]): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (const id of ids) {
    rows.push(
      (await env.DB.prepare(
        `SELECT id, user_id, received_at, receipt_representative_ledger_entry_id, receipt_last_ledger_entry_id,
          receipt_accounts_origin, receipt_accounts_user_id, receipt_request_id, version
        FROM point_ledger_entry WHERE id = ?`,
      )
        .bind(id)
        .first())!,
    );
  }
  return rows;
}

/**
 * 未完了の受領の契機の数を読む。
 */
async function openReceiptTriggers(): Promise<number> {
  return (await env.DB.prepare(
    "SELECT count(*) AS count FROM correction_trigger WHERE kind = 'RECEIPT' AND completed_at IS NULL",
  ).first<number>("count"))!;
}

/**
 * 付与先`criterionId`・対象月の代用評価のバージョンを、適用開始時刻`effectiveAt`で入れる。
 */
async function insertSubstitutionVersion(
  actorId: string,
  criterionId: string,
  evaluationMonth: string,
  sourceId: string,
  effectiveAt: number,
): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO monthly_evaluation_setting (target_evaluation_criterion_id, evaluation_month, version, created_at, updated_at)
      VALUES (?, ?, 1, 0, 0)`,
    ).bind(criterionId, evaluationMonth),
    env.DB.prepare(
      `INSERT INTO monthly_evaluation_setting_version
        (id, target_evaluation_criterion_id, evaluation_month, evaluation_mode, source_evaluation_criterion_id,
         coefficient, actor_user_id, request_id, idempotency_key, effective_at, confirmation_hash)
      VALUES (?, ?, ?, 'SUBSTITUTION', ?, '1', ?, 'req_test', ?, ?, '')`,
    ).bind(
      `mesver_${crypto.randomUUID()}`,
      criterionId,
      evaluationMonth,
      sourceId,
      actorId,
      crypto.randomUUID(),
      effectiveAt,
    ),
  ]);
}

/**
 * 元評価から、GitHubの固有ID`{prefix}-{連番}`の宛先へ1ずつの分配待ち額を、件数分まとめて入れる。
 */
async function insertUnclaimedCredits(
  criterionId: string,
  originLedgerEntryId: string,
  prefix: string,
  count: number,
): Promise<void> {
  await env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ?3 - 1),
    credits(id, account_id) AS (
      SELECT 'ledger_bulk-' || ?4 || '-' || printf('%04d', i), ?4 || '-' || i FROM n
    )
    INSERT INTO point_ledger_entry
      (id, entry_type, evaluation_criterion_id, delta_amount, affects_evaluation_total, evaluation_month, created_at,
       origin_ledger_entry_id, target_ledger_entry_id, parent_ledger_entry_id, recipient_key, recipient_type,
       recipient_provider, recipient_provider_account_id)
    SELECT id, 'DISTRIBUTION_CREDIT', ?1, '1', 1, ?5, ?6, ?2, id, ?2,
      'PROVIDER_ACCOUNT:' || json_array('github', account_id), 'PROVIDER_ACCOUNT', 'github', account_id
    FROM credits`,
  )
    .bind(criterionId, originLedgerEntryId, count, prefix, M2, Date.now() - 1_000)
    .run();
}
