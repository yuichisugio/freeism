import { env } from "cloudflare:workers";
import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import { pointHistoryBodySchema } from "../../../shared/contracts/point-history";
import { insertEvaluationCriterion } from "../../test/support/evaluation-criteria";
import { signInAsNewUser } from "../../test/support/oauth-login";
import {
  insertAmountVisibility,
  insertCorrectionTrigger,
  insertLedgerEntry,
  type LedgerEntryRow,
} from "../../test/support/point-ledger";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { insertUser, updateUserRow, type UserRowState } from "../../test/support/user-rows";

const BASE_TIME = Date.UTC(2026, 10, 1);

/**
 * 利用者の履歴を、指定した本文のQUERYで取得する。
 * 成功の応答の本文は、`shared/contracts`の履歴の本文の定義で検査する。
 */
async function queryHistory(browser: TestBrowser, userId: string, body: object = {}) {
  const response = await browser.fetch(`/api/v1/users/${userId}/history`, {
    method: "QUERY",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.ok) v.parse(pointHistoryBodySchema, await response.clone().json());
  return response;
}

/**
 * 履歴の1ページの本文。
 */
interface HistoryPage {
  data: { kind: string; isCorrection: boolean; changes: Record<string, unknown>[] }[];
  meta: { page: number; pageSize: number; hasPrevious: boolean; hasNext: boolean };
}

/**
 * 利用者の履歴を取得し、200の本文を返す。
 */
async function historyOf(browser: TestBrowser, userId: string, body: object = {}) {
  const response = await queryHistory(browser, userId, body);
  expect(response.status).toBe(200);
  return response.json<HistoryPage>();
}

/**
 * 本人へ確定時に受領した初回行を入れ、そのIDを返す。
 */
function insertReceivedEntry(userId: string, createdAt: number, fields: LedgerEntryRow) {
  return insertLedgerEntry({ userId, createdAt, receivedAt: createdAt, ...fields });
}

/**
 * 増減対象の初回行の訂正差額の行を入れ、そのIDを返す。
 * 確定日時を基準時刻とする訂正の契機も入れる。
 */
async function insertCorrectionEntry(
  userId: string,
  createdAt: number,
  { target, previous, ...fields }: LedgerEntryRow & { target: string; previous: string },
) {
  return insertLedgerEntry({
    userId,
    createdAt,
    isCorrection: true,
    correctionTriggerId: await insertCorrectionTrigger({
      evaluationCriterionId: fields.evaluationCriterionId,
      referenceAt: createdAt,
    }),
    originLedgerEntryId: target,
    targetLedgerEntryId: target,
    previousLedgerEntryId: previous,
    ...fields,
  });
}

/**
 * プロフィール全体と履歴を公開した本人としてログインする。
 */
async function signInAsHistoryOwner() {
  const owner = await signInAsNewUser();
  await updateUserRow(owner.userId, { isProfilePublic: true, isHistoryPublic: true });
  return owner;
}

/**
 * 評価軸を入れ、本人の金額の公開範囲を設定する。
 * 並び順を確かめるため、IDの末尾を指定する。
 */
async function insertAxis(
  userId: string,
  id: string,
  {
    isPublic = true,
    ...visibility
  }: { isPublic?: boolean; isBalancePublic?: boolean; isEvaluationTotalPublic?: boolean } = {},
) {
  await insertEvaluationCriterion({
    id,
    name: `軸${id.slice(-1)}`,
    isPublic,
    updatedByUserId: userId,
  });
  await insertAmountVisibility({ userId, evaluationCriterionId: id, ...visibility });
  return id;
}

/**
 * 利用者の履歴の取得で、本人と公開の範囲・並び順・ページ分け・絞り込みを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1usersuseridhistory
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント増減履歴
 */
describe("履歴の取得", () => {
  it("本人には全部の行を、公開の取得には公開した軸・金額に当たる行だけを、新しい順に実行単位でまとめて返す", async () => {
    const { browser, userId } = await signInAsHistoryOwner();
    const prefix = `criterion_${crypto.randomUUID()}`;
    const balanceAxis = await insertAxis(userId, `${prefix}-1`, { isBalancePublic: true });
    const totalAxis = await insertAxis(userId, `${prefix}-2`, { isEvaluationTotalPublic: true });
    const privateAxis = await insertAxis(userId, `${prefix}-3`, {
      isPublic: false,
      isBalancePublic: true,
      isEvaluationTotalPublic: true,
    });
    const first = await insertReceivedEntry(userId, BASE_TIME, {
      evaluationCriterionId: balanceAxis,
      deltaAmount: "100",
      evaluationMonth: "2026-10",
      evaluationAt: "2026-10-15",
    });
    const evaluation = await insertReceivedEntry(userId, BASE_TIME + 1, {
      evaluationCriterionId: totalAxis,
      deltaAmount: "30",
      evaluationMonth: "2026-11",
      evaluationAt: "2026-11-02T03:04:05Z",
    });
    const debit = await insertReceivedEntry(userId, BASE_TIME + 1, {
      entryType: "DISTRIBUTION_DEBIT",
      evaluationCriterionId: totalAxis,
      deltaAmount: "-20",
      affectsEvaluationTotal: false,
      evaluationMonth: "2026-11",
      originLedgerEntryId: evaluation,
      parentLedgerEntryId: evaluation,
    });
    const hidden = await insertReceivedEntry(userId, BASE_TIME + 2, {
      evaluationCriterionId: privateAxis,
      deltaAmount: "7",
      evaluationMonth: "2026-11",
    });
    const itemOf = (
      kind: string,
      occurredAt: number,
      origin: { evaluationMonth: string; evaluationAt: string | null },
      change: Record<string, string>,
      isOwner: boolean,
    ) => ({
      kind,
      isCorrection: false,
      occurredAt: new Date(occurredAt).toISOString(),
      ...origin,
      changes: [
        { ...change, ...(isOwner ? { receivedAt: new Date(occurredAt).toISOString() } : {}) },
      ],
    });
    const items = (isOwner: boolean) => ({
      hidden: itemOf(
        "DIRECT_EVALUATION",
        BASE_TIME + 2,
        { evaluationMonth: "2026-11", evaluationAt: null },
        {
          evaluationCriterionId: privateAxis,
          name: "軸3",
          deltaAmount: "7",
          firstLedgerEntryId: hidden,
        },
        isOwner,
      ),
      debit: itemOf(
        "DISTRIBUTION",
        BASE_TIME + 1,
        { evaluationMonth: "2026-11", evaluationAt: "2026-11-02T03:04:05Z" },
        {
          evaluationCriterionId: totalAxis,
          name: "軸2",
          deltaAmount: "-20",
          firstLedgerEntryId: debit,
        },
        isOwner,
      ),
      evaluation: itemOf(
        "DIRECT_EVALUATION",
        BASE_TIME + 1,
        { evaluationMonth: "2026-11", evaluationAt: "2026-11-02T03:04:05Z" },
        {
          evaluationCriterionId: totalAxis,
          name: "軸2",
          deltaAmount: "30",
          firstLedgerEntryId: evaluation,
        },
        isOwner,
      ),
      first: itemOf(
        "DIRECT_EVALUATION",
        BASE_TIME,
        { evaluationMonth: "2026-10", evaluationAt: "2026-10-15" },
        {
          evaluationCriterionId: balanceAxis,
          name: "軸1",
          deltaAmount: "100",
          firstLedgerEntryId: first,
        },
        isOwner,
      ),
    });

    const ownerPage = await historyOf(browser, userId);
    const publicPage = await historyOf(createTestBrowser(), userId);

    const owner = items(true);
    expect(ownerPage).toEqual({
      data: [owner.hidden, owner.debit, owner.evaluation, owner.first],
      meta: {
        requestId: expect.stringMatching(/^req_/),
        page: 1,
        pageSize: 20,
        hasPrevious: false,
        hasNext: false,
      },
    });
    const publicItems = items(false);
    expect(publicPage.data).toEqual([publicItems.evaluation, publicItems.first]);
  });

  it("本人は、非公開のプロフィール・履歴でも自分の履歴を取得できる", async () => {
    const { browser, userId } = await signInAsNewUser();
    const axis = await insertAxis(userId, `criterion_${crypto.randomUUID()}`, { isPublic: false });
    await insertReceivedEntry(userId, BASE_TIME, { evaluationCriterionId: axis, deltaAmount: "1" });

    const page = await historyOf(browser, userId);

    expect(page.data).toHaveLength(1);
  });

  it("交換で片方の軸だけ公開なら、公開の取得にはその軸の増減だけを返し、相手の軸と適用倍率を返さない", async () => {
    const { browser, userId } = await signInAsHistoryOwner();
    const prefix = `criterion_${crypto.randomUUID()}`;
    const source = await insertAxis(userId, `${prefix}-1`, { isBalancePublic: true });
    const target = await insertAxis(userId, `${prefix}-2`, {
      isPublic: false,
      isBalancePublic: true,
    });
    const debit = await insertReceivedEntry(userId, BASE_TIME, {
      entryType: "EXCHANGE_DEBIT",
      evaluationCriterionId: source,
      deltaAmount: "-10",
      affectsEvaluationTotal: false,
      evaluationMonth: null,
    });
    const credit = await insertReceivedEntry(userId, BASE_TIME, {
      entryType: "EXCHANGE_CREDIT",
      evaluationCriterionId: target,
      deltaAmount: "15",
      affectsEvaluationTotal: false,
      evaluationMonth: null,
      originLedgerEntryId: debit,
    });

    const ownerPage = await historyOf(browser, userId);
    const publicResponse = await queryHistory(createTestBrowser(), userId);

    expect(ownerPage.data).toEqual([
      expect.objectContaining({
        kind: "EXCHANGE",
        exchangeMultiplier: "1.5",
        changes: [
          expect.objectContaining({ evaluationCriterionId: source, deltaAmount: "-10" }),
          expect.objectContaining({
            evaluationCriterionId: target,
            deltaAmount: "15",
            firstLedgerEntryId: credit,
          }),
        ],
      }),
    ]);
    const publicText = await publicResponse.text();
    const publicPage = JSON.parse(publicText) as HistoryPage;
    expect(publicPage.data).toEqual([
      {
        kind: "EXCHANGE",
        isCorrection: false,
        occurredAt: new Date(BASE_TIME).toISOString(),
        evaluationMonth: null,
        evaluationAt: null,
        changes: [
          {
            evaluationCriterionId: source,
            name: "軸1",
            deltaAmount: "-10",
            firstLedgerEntryId: debit,
          },
        ],
      },
    ]);
    expect(publicText).not.toContain(target);
  });

  it.each([
    ["履歴区画が非公開", { isProfilePublic: true }],
    ["非公開のプロフィール", { isHistoryPublic: true }],
    ["退会済み", { pointsStatus: "CLOSED", isProfilePublic: true, isHistoryPublic: true }],
  ] satisfies [string, UserRowState][])(
    "%sの利用者の公開の取得は、404 RESOURCE_NOT_FOUND を返す",
    async (_, state) => {
      const userId = await insertUser(state);

      const response = await queryHistory(createTestBrowser(), userId);

      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    },
  );

  it("存在しない利用者は、404 RESOURCE_NOT_FOUND を返す", async () => {
    const response = await queryHistory(createTestBrowser(), "missing-user-id");

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
  });

  it("公開の取得は、公開できる増減のない実行を除いてから20件ずつに分ける", async () => {
    const { browser, userId } = await signInAsHistoryOwner();
    const prefix = `criterion_${crypto.randomUUID()}`;
    const publicAxis = await insertAxis(userId, `${prefix}-1`, { isBalancePublic: true });
    const privateAxis = await insertAxis(userId, `${prefix}-2`, {
      isPublic: false,
      isBalancePublic: true,
    });
    for (let index = 0; index < 20; index += 1) {
      await insertReceivedEntry(userId, BASE_TIME + index * 10, {
        evaluationCriterionId: publicAxis,
        deltaAmount: "1",
      });
    }
    for (let index = 0; index < 3; index += 1) {
      await insertReceivedEntry(userId, BASE_TIME + index * 10 + 5, {
        evaluationCriterionId: privateAxis,
        deltaAmount: "1",
      });
    }
    const metaOf = (page: number, hasNext: boolean) => ({
      requestId: expect.any(String),
      page,
      pageSize: 20,
      hasPrevious: page > 1,
      hasNext,
    });

    const publicFirst = await historyOf(createTestBrowser(), userId);
    const ownerFirst = await historyOf(browser, userId);
    const ownerSecond = await historyOf(browser, userId, { page: 2 });

    expect(publicFirst.data).toHaveLength(20);
    expect(publicFirst.meta).toEqual(metaOf(1, false));
    expect(ownerFirst.data).toHaveLength(20);
    expect(ownerFirst.meta).toEqual(metaOf(1, true));
    expect(ownerSecond.data).toHaveLength(3);
    expect(ownerSecond.meta).toEqual(metaOf(2, false));

    await insertReceivedEntry(userId, BASE_TIME + 1_000, {
      evaluationCriterionId: publicAxis,
      deltaAmount: "1",
    });
    const publicAfterFirst = await historyOf(createTestBrowser(), userId);
    const publicAfterSecond = await historyOf(createTestBrowser(), userId, { page: 2 });

    expect(publicAfterFirst.data).toHaveLength(20);
    expect(publicAfterFirst.meta).toEqual(metaOf(1, true));
    expect(publicAfterSecond.data).toEqual([
      expect.objectContaining({ occurredAt: new Date(BASE_TIME).toISOString() }),
    ]);
    expect(publicAfterSecond.meta).toEqual(metaOf(2, false));
  });

  it("操作の種類と評価軸で絞り込み、訂正は元の操作の種類で絞り込んで訂正前後の額を返し、譲渡の相手を本人に返す", async () => {
    const { browser, userId } = await signInAsHistoryOwner();
    const receiver = await insertUser();
    const prefix = `criterion_${crypto.randomUUID()}`;
    const axisA = await insertAxis(userId, `${prefix}-1`, { isBalancePublic: true });
    const axisB = await insertAxis(userId, `${prefix}-2`, { isBalancePublic: true });
    const evaluation = await insertReceivedEntry(userId, BASE_TIME, {
      evaluationCriterionId: axisA,
      deltaAmount: "5",
    });
    await insertReceivedEntry(userId, BASE_TIME, {
      entryType: "DISTRIBUTION_DEBIT",
      evaluationCriterionId: axisA,
      deltaAmount: "-1",
      affectsEvaluationTotal: false,
      originLedgerEntryId: evaluation,
      parentLedgerEntryId: evaluation,
    });
    const transfer = await insertReceivedEntry(userId, BASE_TIME + 1, {
      entryType: "TRANSFER_DEBIT",
      evaluationCriterionId: axisB,
      deltaAmount: "-3",
      affectsEvaluationTotal: false,
      evaluationMonth: null,
    });
    await insertReceivedEntry(receiver, BASE_TIME + 1, {
      entryType: "TRANSFER_CREDIT",
      evaluationCriterionId: axisB,
      deltaAmount: "3",
      affectsEvaluationTotal: false,
      evaluationMonth: null,
      originLedgerEntryId: transfer,
    });
    const substitution = await insertReceivedEntry(userId, BASE_TIME + 2, {
      entryType: "SUBSTITUTION_EVALUATION",
      evaluationCriterionId: axisA,
      deltaAmount: "100",
    });
    await insertCorrectionEntry(userId, BASE_TIME + 3, {
      entryType: "SUBSTITUTION_EVALUATION",
      evaluationCriterionId: axisA,
      deltaAmount: "-50",
      target: substitution,
      previous: substitution,
    });
    const kindsOf = (page: HistoryPage) => page.data.map((item) => [item.kind, item.isCorrection]);

    const distributions = await historyOf(browser, userId, { kind: "DISTRIBUTION" });
    const substitutions = await historyOf(createTestBrowser(), userId, {
      kind: "SUBSTITUTION_EVALUATION",
    });
    const transfers = await historyOf(browser, userId, { kind: "TRANSFER" });
    const axisBItems = await historyOf(browser, userId, { evaluationCriterionId: axisB });
    const none = await historyOf(browser, userId, {
      kind: "DIRECT_EVALUATION",
      evaluationCriterionId: axisB,
    });

    expect(kindsOf(distributions)).toEqual([["DISTRIBUTION", false]]);
    expect(kindsOf(substitutions)).toEqual([
      ["SUBSTITUTION_EVALUATION", true],
      ["SUBSTITUTION_EVALUATION", false],
    ]);
    expect(substitutions.data[0]!.changes).toEqual([
      {
        evaluationCriterionId: axisA,
        name: "軸1",
        deltaAmount: "-50",
        firstLedgerEntryId: substitution,
        previousAmount: "100",
        currentAmount: "50",
      },
    ]);
    expect(substitutions.data[1]!.changes[0]).not.toHaveProperty("previousAmount");
    expect(transfers.data).toEqual([
      expect.objectContaining({ kind: "TRANSFER", counterpartyUserId: receiver }),
    ]);
    expect(kindsOf(axisBItems)).toEqual([["TRANSFER", false]]);
    expect(none.data).toEqual([]);
  });

  it("公開の取得で非公開の評価軸を指定すると、200で空の一覧を返す", async () => {
    const { userId } = await signInAsHistoryOwner();
    const privateAxis = await insertAxis(userId, `criterion_${crypto.randomUUID()}`, {
      isPublic: false,
      isBalancePublic: true,
    });
    await insertReceivedEntry(userId, BASE_TIME, {
      evaluationCriterionId: privateAxis,
      deltaAmount: "1",
    });

    const page = await historyOf(createTestBrowser(), userId, {
      evaluationCriterionId: privateAxis,
    });

    expect(page.data).toEqual([]);
    expect(page.meta.hasNext).toBe(false);
  });

  it("増減対象の初回履歴IDで絞り込むと、その増減対象の初回と訂正の履歴だけを新しい順に返す", async () => {
    const { browser, userId } = await signInAsHistoryOwner();
    const axis = await insertAxis(userId, `criterion_${crypto.randomUUID()}`, {
      isBalancePublic: true,
    });
    const first = await insertReceivedEntry(userId, BASE_TIME, {
      evaluationCriterionId: axis,
      deltaAmount: "10",
    });
    await insertReceivedEntry(userId, BASE_TIME, {
      entryType: "DISTRIBUTION_DEBIT",
      evaluationCriterionId: axis,
      deltaAmount: "-2",
      affectsEvaluationTotal: false,
      originLedgerEntryId: first,
      parentLedgerEntryId: first,
    });
    await insertReceivedEntry(userId, BASE_TIME + 1, {
      evaluationCriterionId: axis,
      deltaAmount: "20",
    });
    await insertCorrectionEntry(userId, BASE_TIME + 2, {
      evaluationCriterionId: axis,
      deltaAmount: "-4",
      target: first,
      previous: first,
    });
    const summaryOf = (page: HistoryPage) =>
      page.data.map((item) => [
        item.isCorrection,
        item.changes.map((change) => change.deltaAmount),
      ]);

    const ownerPage = await historyOf(browser, userId, { firstLedgerEntryId: first });
    const publicPage = await historyOf(createTestBrowser(), userId, { firstLedgerEntryId: first });
    const corrections = await historyOf(browser, userId, {
      firstLedgerEntryId: first,
      kind: "DISTRIBUTION",
    });

    expect(summaryOf(ownerPage)).toEqual([
      [true, ["-4"]],
      [false, ["10"]],
    ]);
    expect(ownerPage.data[0]!.changes[0]).toMatchObject({
      firstLedgerEntryId: first,
      previousAmount: "10",
      currentAmount: "6",
    });
    expect(summaryOf(publicPage)).toEqual(summaryOf(ownerPage));
    expect(corrections.data).toEqual([]);
  });

  it("公開の取得で、公開条件を満たさない軸の増減対象を指定すると、200で空の一覧を返す", async () => {
    const { browser, userId } = await signInAsHistoryOwner();
    const prefix = `criterion_${crypto.randomUUID()}`;
    const privateAxis = await insertAxis(userId, `${prefix}-1`, {
      isPublic: false,
      isBalancePublic: true,
    });
    const hiddenAmountAxis = await insertAxis(userId, `${prefix}-2`);
    const privateEntry = await insertReceivedEntry(userId, BASE_TIME, {
      evaluationCriterionId: privateAxis,
      deltaAmount: "1",
    });
    const hiddenAmountEntry = await insertReceivedEntry(userId, BASE_TIME + 1, {
      evaluationCriterionId: hiddenAmountAxis,
      deltaAmount: "1",
    });

    const privatePage = await historyOf(createTestBrowser(), userId, {
      firstLedgerEntryId: privateEntry,
    });
    const hiddenAmountPage = await historyOf(createTestBrowser(), userId, {
      firstLedgerEntryId: hiddenAmountEntry,
    });
    const ownerPage = await historyOf(browser, userId, { firstLedgerEntryId: privateEntry });

    expect(privatePage.data).toEqual([]);
    expect(hiddenAmountPage.data).toEqual([]);
    expect(ownerPage.data).toHaveLength(1);
  });

  it("未受領の対象の行は含めず、受領後は受領前に記録した訂正も含めて受領日時とともに返す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const axis = await insertAxis(userId, `criterion_${crypto.randomUUID()}`);
    const unclaimed = await insertLedgerEntry({
      userId,
      createdAt: BASE_TIME,
      evaluationCriterionId: axis,
      deltaAmount: "10",
    });
    await insertCorrectionEntry(userId, BASE_TIME + 1, {
      evaluationCriterionId: axis,
      deltaAmount: "-4",
      target: unclaimed,
      previous: unclaimed,
    });

    const before = await historyOf(browser, userId);
    await env.DB.prepare("UPDATE point_ledger_entry SET received_at = ? WHERE id = ?")
      .bind(BASE_TIME + 2, unclaimed)
      .run();
    const after = await historyOf(browser, userId);

    expect(before.data).toEqual([]);
    const receivedAt = new Date(BASE_TIME + 2).toISOString();
    expect(after.data.map((item) => item.changes)).toEqual([
      [expect.objectContaining({ deltaAmount: "-4", currentAmount: "6", receivedAt })],
      [expect.objectContaining({ deltaAmount: "10", receivedAt })],
    ]);
  });

  it("増減0の行は、評価の初回行を除いて含めない", async () => {
    const { browser, userId } = await signInAsNewUser();
    const axis = await insertAxis(userId, `criterion_${crypto.randomUUID()}`);
    const evaluation = await insertReceivedEntry(userId, BASE_TIME, {
      evaluationCriterionId: axis,
    });
    await insertReceivedEntry(userId, BASE_TIME, {
      entryType: "DISTRIBUTION_NOT_ESTABLISHED",
      evaluationCriterionId: axis,
      affectsEvaluationTotal: false,
      originLedgerEntryId: evaluation,
      parentLedgerEntryId: evaluation,
    });
    await insertReceivedEntry(userId, BASE_TIME + 1, {
      entryType: "SUBSTITUTION_EVALUATION",
      evaluationCriterionId: axis,
    });
    await insertCorrectionEntry(userId, BASE_TIME + 2, {
      evaluationCriterionId: axis,
      target: evaluation,
      previous: evaluation,
    });

    const page = await historyOf(browser, userId);

    expect(page.data.map((item) => [item.kind, item.changes[0]!.deltaAmount])).toEqual([
      ["SUBSTITUTION_EVALUATION", "0"],
      ["DIRECT_EVALUATION", "0"],
    ]);
  });

  it.each([
    ["不正な操作の種類", { kind: "CORRECTION" }],
    ["0のページ番号", { page: 0 }],
    ["空の評価軸のID", { evaluationCriterionId: "" }],
    ["空の初回履歴ID", { firstLedgerEntryId: "" }],
    ["65文字の初回履歴ID", { firstLedgerEntryId: "x".repeat(65) }],
  ])("%sは、422 VALIDATION_FAILED で拒否する", async (_, body) => {
    const { browser, userId } = await signInAsNewUser();

    const response = await queryHistory(browser, userId, body);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });
});
