import BigNumber from "bignumber.js";
import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import type { BatchItem } from "drizzle-orm/batch";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { createIdempotencyResult } from "../../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../../domain/ids/prefixed-id";
import {
  type AccountWrite,
  accountKeyOf,
  planAccountChanges,
} from "../../../domain/points/point-account-plan";
import { recipientKeyOf } from "../../../domain/distribution/recipient-key";
import type { NewLedgerEntry } from "../../../domain/points/point-ledger-entry";
import { insertPointAccount } from "../../../test/support/point-ledger";
import { insertPublicAxes } from "../../../test/support/point-packages";
import { insertUser } from "../../../test/support/user-rows";
import { saveIdempotencyResultQueries } from "./d1-idempotency-result-repository";
import {
  findPointAccountStates,
  isPointAccountConflict,
  pointLedgerCommitQueries,
} from "./d1-point-ledger-queries";

const db = drizzle(env.DB);
const NOW = Date.UTC(2026, 10, 4, 12);

let userId: string;
let otherUserId: string;
let axis: string;
let otherAxis: string;

beforeEach(async () => {
  userId = await insertUser();
  otherUserId = await insertUser();
  const axes = await insertPublicAxes(userId, 2);
  axis = axes[0]!;
  otherAxis = axes[1]!;
});

/**
 * 初回行を作る。
 * 増減対象を自分のIDにし、元取引を指定しない場合は元取引も自分のIDにする。
 */
function initialEntry(
  fields: Omit<NewLedgerEntry, "id" | "originLedgerEntryId" | "targetLedgerEntryId"> & {
    originLedgerEntryId?: string;
  },
): NewLedgerEntry {
  const id = createPrefixedId("ledger");
  return { id, originLedgerEntryId: id, targetLedgerEntryId: id, ...fields };
}

/**
 * 本人へ確定した直接評価の初回行を作る。
 */
function directEvaluation(recipientId: string, amount: string): NewLedgerEntry {
  return initialEntry({
    entryType: "DIRECT_EVALUATION",
    evaluationCriterionId: axis,
    deltaAmount: new BigNumber(amount),
    affectsEvaluationTotal: true,
    evaluationMonth: "2026-11",
    recipientKey: `USER:${recipientId}`,
    userId: recipientId,
    recipientType: "ACCOUNTS_USER",
    recipientAccountsOrigin: "https://accounts.example",
    recipientAccountsUserId: `accounts-${recipientId}`,
    receivedAt: NOW,
  });
}

/**
 * 履歴と口座の書き込みに、同じbatchへ入れるほかの文を足して確定する。
 */
function commit(
  entries: NewLedgerEntry[],
  accountWrites: AccountWrite[],
  otherQueries: BatchItem<"sqlite">[] = [],
) {
  const [first, ...rest] = [
    ...pointLedgerCommitQueries(db, { now: NOW, entries, accountWrites }),
    ...otherQueries,
  ];
  return db.batch([first!, ...rest]);
}

/**
 * 増減を口座へ足した最終値の書き込みを、D1の現在値から作る。
 * 本人が決まっている行だけを、その本人の口座へ反映する。
 */
async function accountWritesOf(entries: NewLedgerEntry[]): Promise<AccountWrite[]> {
  const reflections = entries.flatMap((entry) =>
    entry.userId === undefined
      ? []
      : [
          {
            userId: entry.userId,
            evaluationCriterionId: entry.evaluationCriterionId,
            deltaAmount: entry.deltaAmount,
            affectsEvaluationTotal: entry.affectsEvaluationTotal,
            requiresSufficientBalance: false,
          },
        ],
  );
  const plan = planAccountChanges(await findPointAccountStates(db, reflections), reflections);
  if (!plan.ok) throw new Error(plan.reason);
  return plan.writes;
}

/**
 * 指定したIDの履歴の行を、IDの順にD1から読む。
 */
async function findLedgerRows(ids: string[]) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM point_ledger_entry WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id",
  )
    .bind(JSON.stringify(ids))
    .all();
  return results;
}

/**
 * 本人と評価軸の口座の行をD1から読む。
 */
function findAccountRow(accountUserId: string, evaluationCriterionId: string) {
  return env.DB.prepare(
    "SELECT balance, evaluation_total, version, created_at, updated_at FROM point_account WHERE user_id = ? AND evaluation_criterion_id = ?",
  )
    .bind(accountUserId, evaluationCriterionId)
    .first();
}

/**
 * 同じbatchへ入れる冪等性の結果の文と、その結果が保存されたかを調べる関数を作る。
 */
function idempotencyResultOf(idempotencyKey: string) {
  const result = createIdempotencyResult({
    scope: { owner: { userId }, operation: "DIRECT_EVALUATION_COMMIT", idempotencyKey },
    requestHash: "0".repeat(64),
    status: 200,
    resultId: null,
    data: {},
    committedAt: NOW,
    followUpPending: false,
    inputPending: false,
  });
  return {
    queries: [...saveIdempotencyResultQueries(db, result)],
    count: () =>
      env.DB.prepare("SELECT count(*) AS count FROM idempotency_result WHERE idempotency_key = ?")
        .bind(idempotencyKey)
        .first("count"),
  };
}

/**
 * 増減履歴と口座の最終値を、同じbatchで保存する文を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#d1の一括書き込み制約
 */
describe("ポイント増減履歴と口座の確定", () => {
  it("保存した履歴と口座を、そのまま読み直せる", async () => {
    await insertPointAccount({
      userId,
      evaluationCriterionId: axis,
      balance: "10",
      evaluationTotal: "10",
      version: 2,
    });
    const evaluation: NewLedgerEntry = {
      ...directEvaluation(userId, "100"),
      evaluationAt: "2026-11-04",
      resolutionResult: "MATCHED",
      resolvedAccountsOrigin: "https://accounts.example",
      resolvedAccountsUserId: `accounts-${userId}`,
      resolvedAt: NOW - 1,
      actorUserId: otherUserId,
      requestId: "req_1",
      idempotencyKey: "form-key",
      inputRowNumber: 1,
      memo: "ありがとう",
    };
    const debit = initialEntry({
      entryType: "DISTRIBUTION_DEBIT",
      evaluationCriterionId: axis,
      deltaAmount: new BigNumber("-30.0001"),
      affectsEvaluationTotal: false,
      evaluationMonth: "2026-11",
      originLedgerEntryId: evaluation.id,
      parentLedgerEntryId: evaluation.id,
      recipientKey: `USER:${userId}`,
      userId,
      receivedAt: NOW,
    });
    const pendingCredit = initialEntry({
      entryType: "DISTRIBUTION_CREDIT",
      evaluationCriterionId: axis,
      deltaAmount: new BigNumber("30.0001"),
      affectsEvaluationTotal: true,
      evaluationMonth: "2026-11",
      originLedgerEntryId: evaluation.id,
      parentLedgerEntryId: evaluation.id,
      recipientKey: 'URL:["https://example.com/a"]',
      recipientType: "URL",
      recipientProfileUrls: ["https://example.com/a", "https://example.com/b"],
    });
    const firstAccountEvaluation = directEvaluation(otherUserId, "5");
    const entries = [evaluation, debit, pendingCredit, firstAccountEvaluation];

    await commit(entries, await accountWritesOf(entries));

    expect(await findLedgerRows(entries.map((entry) => entry.id))).toEqual(
      [
        {
          ...expectedLedgerRow(evaluation),
          evaluation_at: "2026-11-04",
          resolution_result: "MATCHED",
          resolved_accounts_origin: "https://accounts.example",
          resolved_accounts_user_id: `accounts-${userId}`,
          resolved_at: NOW - 1,
          actor_user_id: otherUserId,
          request_id: "req_1",
          idempotency_key: "form-key",
          input_row_number: 1,
          memo: "ありがとう",
        },
        {
          ...expectedLedgerRow(debit),
          recipient_type: null,
          recipient_accounts_origin: null,
          recipient_accounts_user_id: null,
          parent_ledger_entry_id: evaluation.id,
        },
        {
          ...expectedLedgerRow(pendingCredit),
          user_id: null,
          received_at: null,
          recipient_type: "URL",
          recipient_profile_urls: '["https://example.com/a","https://example.com/b"]',
          recipient_accounts_origin: null,
          recipient_accounts_user_id: null,
          parent_ledger_entry_id: evaluation.id,
        },
        expectedLedgerRow(firstAccountEvaluation),
      ].sort((a, b) => a.id.localeCompare(b.id)),
    );
    expect(await findAccountRow(userId, axis)).toEqual(
      expect.objectContaining({
        balance: "79.9999",
        evaluation_total: "110",
        version: 3,
        updated_at: NOW,
      }),
    );
    expect(await findAccountRow(otherUserId, axis)).toEqual({
      balance: "5",
      evaluation_total: "5",
      version: 1,
      created_at: NOW,
      updated_at: NOW,
    });

    const states = await findPointAccountStates(db, [
      { userId, evaluationCriterionId: axis },
      { userId: otherUserId, evaluationCriterionId: axis },
      { userId: otherUserId, evaluationCriterionId: otherAxis },
    ]);
    expect(
      [...states].map(([key, state]) => [
        key,
        state.balance.toFixed(),
        state.evaluationTotal.toFixed(),
        state.version,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [accountKeyOf(userId, axis), "79.9999", "110", 3],
        [accountKeyOf(otherUserId, axis), "5", "5", 1],
      ]),
    );
    expect(states.size).toBe(2);
  });

  it("読んだ後に口座が更新されていれば、履歴・口座・同じbatchのほかの文を全件取り消す", async () => {
    await insertPointAccount({ userId, evaluationCriterionId: axis, balance: "10", version: 2 });
    const entries = [directEvaluation(userId, "1"), directEvaluation(otherUserId, "1")];
    const staleWrites = (await accountWritesOf(entries)).map((write) =>
      write.userId === userId ? { ...write, expectedVersion: 1 } : write,
    );
    const idempotency = idempotencyResultOf("stale-account");

    const error = await commit(entries, staleWrites, idempotency.queries).catch(
      (caught: unknown) => caught,
    );

    expect(isPointAccountConflict(error)).toBe(true);
    expect(await findLedgerRows(entries.map((entry) => entry.id))).toEqual([]);
    expect(await findAccountRow(userId, axis)).toMatchObject({ balance: "10", version: 2 });
    expect(await findAccountRow(otherUserId, axis)).toBeNull();
    expect(await idempotency.count()).toBe(0);
  });

  it("同じ口座を初めて作る2つの確定は、片方だけを確定する", async () => {
    const prepared = await Promise.all(
      ["1", "2"].map(async (amount) => {
        const entry = directEvaluation(userId, amount);
        return { entry, writes: await accountWritesOf([entry]) };
      }),
    );

    const results = await Promise.allSettled(
      prepared.map(({ entry, writes }) => commit([entry], writes)),
    );

    const committed = prepared.filter((_, index) => results[index]!.status === "fulfilled");
    const rejected = results.flatMap((result) => (result.status === "rejected" ? [result] : []));
    expect(committed).toHaveLength(1);
    expect(rejected.map((result) => isPointAccountConflict(result.reason))).toEqual([true]);
    expect(await findLedgerRows(prepared.map(({ entry }) => entry.id))).toEqual([
      expect.objectContaining({ id: committed[0]!.entry.id }),
    ]);
    expect(await findAccountRow(userId, axis)).toMatchObject({
      balance: committed[0]!.entry.deltaAmount.toFixed(),
      version: 1,
    });
  });

  it("URL候補を宛先にした対象の初回行は、受取先キーの正規化したURL候補ごとに補助表へも書く", async () => {
    const evaluation = initialEntry({
      entryType: "DIRECT_EVALUATION",
      evaluationCriterionId: axis,
      deltaAmount: new BigNumber("10"),
      affectsEvaluationTotal: true,
      evaluationMonth: "2026-11",
      // 入力のURL候補は入力のまま保存し、受取先キーは正規化した候補を持つ。
      recipientKey: recipientKeyOf({
        type: "URL",
        profileUrls: ["https://example.com/a", "https://example.com/b"],
      }),
      recipientType: "URL",
      recipientProfileUrls: ["https://EXAMPLE.com/a#x", "https://example.com/b"],
    });
    const userEvaluation = directEvaluation(otherUserId, "5");

    await commit([evaluation, userEvaluation], await accountWritesOf([userEvaluation]));

    const { results } = await env.DB.prepare(
      `SELECT normalized_url, target_ledger_entry_id FROM ledger_recipient_url
      WHERE target_ledger_entry_id IN (?, ?) ORDER BY normalized_url`,
    )
      .bind(evaluation.id, userEvaluation.id)
      .all();
    expect(results).toEqual([
      { normalized_url: "https://example.com/a", target_ledger_entry_id: evaluation.id },
      { normalized_url: "https://example.com/b", target_ledger_entry_id: evaluation.id },
    ]);
  });

  it("1つの文字列の上限（2MB）を超える量の履歴は、JSONを分けた文にして1回のbatchで保存する", async () => {
    const entries = largeEntries();

    const queries = pointLedgerCommitQueries(db, { now: NOW, entries, accountWrites: [] });
    const [first, ...rest] = queries;
    await db.batch([first!, ...rest]);

    // ローカルのD1は文字列の上限を検査しないため、文の引数の大きさを直接確かめる。
    expect(queries.length).toBeGreaterThan(1);
    expect(Math.max(...queries.map(largestParameterBytesOf))).toBeLessThanOrEqual(2_000_000);
    expect(await countLedgerRows()).toBe(2_000);
  });

  it("JSONを分けた後ろの文で失敗した確定は、前の文の履歴も残さない", async () => {
    const entries = largeEntries();
    const duplicated = { ...entries[0]!, targetLedgerEntryId: entries[0]!.id };

    await expect(commit([...entries, duplicated], [])).rejects.toThrow();

    expect(await countLedgerRows()).toBe(0);
  });

  it("同じ計算の組の行が重なる確定は、口座を含めて全件取り消す", async () => {
    const debit = initialEntry({
      entryType: "TRANSFER_DEBIT",
      evaluationCriterionId: axis,
      deltaAmount: new BigNumber("-2"),
      affectsEvaluationTotal: false,
      recipientKey: `USER:${userId}`,
      userId,
      receivedAt: NOW,
    });
    // 親・訂正契機・対象月などの空の列も同じ値とみなし、同じ受取先への加算の重複を拒否する。
    const credits = [1, 2].map(() =>
      initialEntry({
        entryType: "TRANSFER_CREDIT",
        evaluationCriterionId: axis,
        deltaAmount: new BigNumber("1"),
        affectsEvaluationTotal: false,
        originLedgerEntryId: debit.id,
        recipientKey: `USER:${otherUserId}`,
        userId: otherUserId,
        receivedAt: NOW,
      }),
    );
    const entries = [debit, ...credits];

    const error = await commit(entries, await accountWritesOf(entries)).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(Error);
    expect(isPointAccountConflict(error)).toBe(false);
    expect(await findLedgerRows(entries.map((entry) => entry.id))).toEqual([]);
    expect(await findAccountRow(userId, axis)).toBeNull();
    expect(await findAccountRow(otherUserId, axis)).toBeNull();
  });
});

// --------------------------------------------------

/**
 * 1つの文字列の上限（2MB）を超える量になる、最大の大きさに近い宛先とメモを持つ2,000行の履歴を作る。
 */
function largeEntries(): NewLedgerEntry[] {
  const urls = Array.from(
    { length: 5 },
    (_, index) => `https://example.com/${"u".repeat(480)}/${index}`,
  );
  return Array.from({ length: 2_000 }, (_, index) =>
    initialEntry({
      entryType: "DIRECT_EVALUATION",
      evaluationCriterionId: axis,
      deltaAmount: new BigNumber(index),
      affectsEvaluationTotal: true,
      evaluationMonth: "2026-11",
      recipientKey: recipientKeyOf({ type: "URL", profileUrls: urls }),
      recipientType: "URL",
      recipientProfileUrls: urls,
      memo: "評".repeat(200),
    }),
  );
}

/**
 * このテストの評価軸の履歴の行数をD1から数える。
 */
async function countLedgerRows(): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT count(*) AS count FROM point_ledger_entry WHERE evaluation_criterion_id = ?",
  )
    .bind(axis)
    .first<{ count: number }>();
  return row!.count;
}

/**
 * 文の引数のうち、最も大きい文字列のUTF-8のバイト数を返す。
 */
function largestParameterBytesOf(query: BatchItem<"sqlite">): number {
  const { params } = (query as unknown as { toSQL(): { params: unknown[] } }).toSQL();
  return Math.max(...params.map((param) => new TextEncoder().encode(String(param)).byteLength));
}

/**
 * 直接評価の初回行を確定した後の、D1の行の値。
 * 個別の列は、各テストで上書きする。
 */
function expectedLedgerRow(entry: NewLedgerEntry) {
  return {
    id: entry.id,
    entry_type: entry.entryType,
    is_correction: 0,
    evaluation_criterion_id: entry.evaluationCriterionId,
    delta_amount: entry.deltaAmount.toFixed(),
    affects_evaluation_total: entry.affectsEvaluationTotal ? 1 : 0,
    evaluation_month: entry.evaluationMonth ?? null,
    evaluation_at: null,
    created_at: NOW,
    origin_ledger_entry_id: entry.originLedgerEntryId,
    target_ledger_entry_id: entry.targetLedgerEntryId,
    previous_ledger_entry_id: null,
    parent_ledger_entry_id: null,
    substitution_source_ledger_entry_id: null,
    correction_trigger_id: null,
    monthly_evaluation_setting_version_id: null,
    recipient_key: entry.recipientKey ?? null,
    user_id: entry.userId ?? null,
    recipient_type: "ACCOUNTS_USER",
    recipient_profile_urls: null,
    recipient_accounts_origin: "https://accounts.example",
    recipient_accounts_user_id: `accounts-${entry.userId}`,
    recipient_provider: null,
    recipient_provider_account_id: null,
    recipient_provider_username: null,
    resolution_result: null,
    resolved_accounts_origin: null,
    resolved_accounts_user_id: null,
    resolved_at: null,
    received_at: NOW,
    receipt_accounts_origin: null,
    receipt_accounts_user_id: null,
    receipt_request_id: null,
    receipt_representative_ledger_entry_id: null,
    receipt_last_ledger_entry_id: null,
    version: 1,
    actor_user_id: null,
    request_id: null,
    idempotency_key: null,
    input_row_number: null,
    memo: null,
    exchange_amount_basis: null,
    exchange_input_amount: null,
    settlement_client_id: null,
  };
}
