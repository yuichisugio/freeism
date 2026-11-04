import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import type { IdempotencyScope } from "../../domain/idempotency/idempotency-result";
import { CountingD1Database, d1CallBudgetOf } from "../../infrastructure/db/counting-d1-database";
import { D1DistributionRepository } from "../../infrastructure/db/repositories/d1-distribution-repository";
import { D1IdempotencyResultRepository } from "../../infrastructure/db/repositories/d1-idempotency-result-repository";
import { startLedgerFollowUpQueries } from "../../infrastructure/db/repositories/d1-ledger-follow-up-queries";
import { D1PointPackageRepository } from "../../infrastructure/db/repositories/d1-point-package-repository";
import { insertAutoDistributionSetting } from "../../test/support/auto-distribution";
import { insertEvaluationCriterion } from "../../test/support/evaluation-criteria";
import { insertLedgerEntry, insertPointAccount } from "../../test/support/point-ledger";
import { insertPointPackage } from "../../test/support/point-packages";
import { insertUser } from "../../test/support/user-rows";
import worker from "../../test/support/worker-entry";
import { executeIdempotently } from "../idempotency/execute-idempotently";
import type { LogEntry, LogWriter } from "../ports/log-writer";
import type { AdvanceDistributionDependencies } from "./advance-distribution";
import { continueAllFollowUps } from "./continue-follow-ups";

const REFERENCE_AT = Date.UTC(2026, 8, 1, 9, 0, 0, 125);
const NOW = REFERENCE_AT + 60_000;
const MONTH = "2026-09";
const DAY_MS = 86_400_000;
const REQUEST_HASH = "0".repeat(64);

let actorId: string;

beforeEach(async () => {
  actorId = await insertUser();
  // 日次Cronは続きの行の全体を進めるため、前のテストの続きを残さない。
  await env.DB.prepare("DELETE FROM ledger_follow_up").run();
});

/**
 * 元取引の行・本人設定・冪等性の結果・続きの行をD1へ直接入れ、本人の再送で続きが進むことを確かめる。
 * 分配・訂正を伴う操作の経路はまだないため、冪等性の処理を直接呼ぶ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
describe("本人の再送での続き", () => {
  it("未完了の結果を同じキーで再送すると、操作本体を繰り返さずに続きを進め、完了した結果を返す", async () => {
    const { a, c, y } = await insertSimpleDistribution();
    const { scope, originIds } = await startOperation(a, y, [{ amount: "100" }]);

    const { result } = await resend(scope);

    expect(result).toMatchObject({
      status: 201,
      data: { completion: "COMPLETED" },
      followUpPending: false,
      expiresAt: NOW + DAY_MS,
    });
    expect(await creditsOf(originIds[0]!)).toEqual([{ user_id: c, delta_amount: "30" }]);
    expect(await followUpCount()).toBe(0);
  });

  it("完了した結果の再送は、保存した結果をそのまま返し、行を増やさない", async () => {
    const { a, y } = await insertSimpleDistribution();
    const { scope, originIds } = await startOperation(a, y, [{ amount: "100" }]);
    const { result: completed } = await resend(scope);
    const credits = await creditsOf(originIds[0]!);

    const { result, callCount } = await resend(scope);

    expect(result).toEqual(completed);
    expect(callCount).toBe(1);
    expect(await creditsOf(originIds[0]!)).toEqual(credits);
  });

  it("予算が足りなければ、確定できた段階まで進めて未完了の結果を返し、次の再送で残りを確定する", async () => {
    const x = await insertCriterion();
    const w = await insertCriterion();
    const y = await insertCriterion();
    const [a, b, c] = [await insertUser(), await insertUser(), await insertUser()];
    await insertUserEvaluation({ userId: b, criterionId: x, amount: "1" });
    await insertUserEvaluation({ userId: c, criterionId: w, amount: "1" });
    await registerSetting(a, "50", x);
    await registerSetting(b, "50", w);
    const { scope, originIds } = await startOperation(a, y, [{ amount: "100" }]);

    // 深さ0の読み出しと確定はできるが、深さ1の確定はできない上限にする。
    const stopped = await resend(scope, { limit: 11 });

    expect(stopped.callCount).toBeLessThanOrEqual(11);
    expect(stopped.result).toMatchObject({
      data: { completion: "INCOMPLETE" },
      followUpPending: true,
      expiresAt: null,
    });
    expect(await creditsOf(originIds[0]!)).toEqual([{ user_id: b, delta_amount: "50" }]);

    const { result } = await resend(scope);

    expect(result).toMatchObject({ data: { completion: "COMPLETED" }, followUpPending: false });
    expect(await creditsOf(originIds[0]!)).toEqual(
      byUserId([
        { user_id: b, delta_amount: "50" },
        { user_id: c, delta_amount: "25" },
      ]),
    );
  });

  it("後の元取引の確定でD1が失敗しても、例外を上げずに未完了を返し、確定済みの元取引を残す", async () => {
    const { a, c, y } = await insertSimpleDistribution();
    const { scope, originIds } = await startOperation(a, y, [
      { amount: "100", createdAt: REFERENCE_AT },
      { amount: "10", createdAt: REFERENCE_AT + 1 },
    ]);
    const [first, second] = originIds as [string, string];
    const logWriter = new RecordingLogWriter();

    const { result } = await resend(scope, {
      distributionsOf: (database) => new FailingCommitRepository(database, 1),
      logWriter,
    });

    expect(result).toMatchObject({ data: { completion: "INCOMPLETE" }, followUpPending: true });
    expect(await creditsOf(first)).toEqual([{ user_id: c, delta_amount: "30" }]);
    expect(await creditsOf(second)).toEqual([]);
    expect(await followUpOriginIds()).toEqual([second]);
    expect(logWriter.entries).toEqual([
      expect.objectContaining({ level: "error", event: "FOLLOW_UP_FAILED", outcome: "FAILED" }),
    ]);

    const { result: retried } = await resend(scope);

    expect(retried).toMatchObject({ data: { completion: "COMPLETED" }, followUpPending: false });
    expect(await creditsOf(second)).toEqual([{ user_id: c, delta_amount: "3" }]);
  });
});

/**
 * 日次Cronで、続きの行の全体を元取引の基準時刻の古い順に進めることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
describe("日次Cronでの続き", () => {
  it("期限切れの結果を消した後、続きを元取引の基準時刻の古い順に予算まで進め、残りを翌日へ持ち越す", async () => {
    await insertExpiredResult();
    const y = await insertCriterion();
    // 入れた順と基準時刻の順を変え、本人設定のない元取引を予算に収まらない件数だけ入れる。
    const offsets = [7, 2, 11, 0, 5, 13, 9, 1, 14, 4, 8, 12, 3, 10, 6];
    const origins: { originId: string; referenceAt: number }[] = [];
    for (const offset of offsets) {
      const referenceAt = REFERENCE_AT + offset;
      const { originIds } = await startOperation(await insertUser(), y, [
        { amount: "1", createdAt: referenceAt },
      ]);
      origins.push({ originId: originIds[0]!, referenceAt });
    }
    const oldestFirst = origins
      .toSorted((left, right) => left.referenceAt - right.referenceAt)
      .map(({ originId }) => originId);

    await worker.scheduled(createScheduledController({ scheduledTime: NOW }), env);

    expect(await expiredResultCount()).toBe(0);
    const remaining = await followUpOriginIds();
    expect(remaining.length).toBeGreaterThan(0);
    expect(remaining.length).toBeLessThan(origins.length);
    expect(remaining).toEqual(oldestFirst.slice(origins.length - remaining.length));

    await worker.scheduled(createScheduledController({ scheduledTime: NOW + DAY_MS }), env);

    expect(await followUpOriginIds()).toEqual([]);
    expect(await pendingResultCount()).toBe(0);
  });

  it("操作した本人が退会していても、続きを進めて結果を完了にする", async () => {
    const { a, c, y } = await insertSimpleDistribution();
    const { scope, originIds } = await startOperation(a, y, [{ amount: "100" }]);
    await env.DB.prepare("UPDATE user SET points_status = 'CLOSED' WHERE id = ?").bind(a).run();

    await worker.scheduled(createScheduledController({ scheduledTime: NOW }), env);

    expect(await creditsOf(originIds[0]!)).toEqual([{ user_id: c, delta_amount: "30" }]);
    expect(await storedResultOf(scope)).toEqual({
      result_body: JSON.stringify({ completion: "COMPLETED" }),
      follow_up_pending: 0,
      expires_at: NOW + DAY_MS,
    });
  });

  it("元取引の続きで失敗しても後の元取引へ進み、失敗した元取引の配る軸を計算元にする元取引は待たせる", async () => {
    const x = await insertCriterion();
    const y = await insertCriterion();
    const [a, b, c, d, e] = [
      await insertUser(),
      await insertUser(),
      await insertUser(),
      await insertUser(),
      await insertUser(),
    ];
    await insertUserEvaluation({ userId: c, criterionId: x, amount: "1" });
    await insertUserEvaluation({ userId: e, criterionId: y, amount: "100" });
    await registerSetting(b, "30", x);
    await registerSetting(d, "30", y);
    const failing = await startOperation(a, y, [{ amount: "100", createdAt: REFERENCE_AT - 2 }]);
    const independent = await startOperation(b, await insertCriterion(), [
      { amount: "100", createdAt: REFERENCE_AT - 1 },
    ]);
    const dependent = await startOperation(d, await insertCriterion(), [{ amount: "100" }]);
    const failingId = failing.originIds[0]!;
    const logWriter = new RecordingLogWriter();

    await runCron({
      distributionsOf: (database) => new FailingOriginRepository(database, failingId),
      logWriter,
    });

    expect(await followUpOriginIds()).toEqual([failingId, dependent.originIds[0]]);
    expect(await creditsOf(independent.originIds[0]!)).toEqual([
      { user_id: c, delta_amount: "30" },
    ]);
    expect(await creditsOf(dependent.originIds[0]!)).toEqual([]);
    expect(logWriter.entries).toEqual([
      expect.objectContaining({ level: "error", event: "FOLLOW_UP_FAILED" }),
    ]);

    await runCron();

    expect(await followUpOriginIds()).toEqual([]);
    // 失敗した元取引のAさんの受取と、Eさんの評価で、同じ重みに分ける。
    expect(await creditsOf(dependent.originIds[0]!)).toEqual(
      byUserId([
        { user_id: a, delta_amount: "15" },
        { user_id: e, delta_amount: "15" },
      ]),
    );
  });
});

// --------------------------------------------------

/**
 * 構造化ログへ書いた項目を覚える書き手。
 */
class RecordingLogWriter implements LogWriter {
  readonly entries: LogEntry[] = [];

  write(entry: LogEntry): void {
    this.entries.push(entry);
  }

  audit(): void {}
}

/**
 * 指定した回数の確定の後、確定のたびにD1の失敗を投げる保存先。
 */
class FailingCommitRepository extends D1DistributionRepository {
  #commits = 0;

  constructor(
    db: DrizzleD1Database,
    private readonly successfulCommits: number,
  ) {
    super(db);
  }

  override async commit(input: Parameters<D1DistributionRepository["commit"]>[0]) {
    this.#commits += 1;
    if (this.#commits > this.successfulCommits) throw new Error("D1_ERROR: unavailable");
    return super.commit(input);
  }
}

/**
 * 指定した元取引の読み出しで、D1の失敗を投げる保存先。
 */
class FailingOriginRepository extends D1DistributionRepository {
  constructor(
    db: DrizzleD1Database,
    private readonly failingOriginId: string,
  ) {
    super(db);
  }

  override findOrigin(originLedgerEntryId: string) {
    if (originLedgerEntryId === this.failingOriginId) throw new Error("D1_ERROR: unavailable");
    return super.findOrigin(originLedgerEntryId);
  }
}

/**
 * 呼び出しを数えるD1で、続きの処理の依存を作る。
 */
function followUpDependenciesOf(
  db: CountingD1Database,
  {
    distributionsOf = (database) => new D1DistributionRepository(database),
    logWriter = new RecordingLogWriter(),
  }: FollowUpOptions,
): AdvanceDistributionDependencies {
  const database = drizzle(db);
  return {
    distributions: distributionsOf(database),
    pointPackages: new D1PointPackageRepository(database),
    logWriter,
    logContext: { environment: "local" },
  };
}

/**
 * 続きの処理の、保存先とログの書き手の差し替え。
 */
interface FollowUpOptions {
  distributionsOf?: (database: DrizzleD1Database) => D1DistributionRepository;
  logWriter?: RecordingLogWriter;
}

/**
 * 同じ識別範囲・同じ内容で、1回のWorker実行の分だけ再送する。
 * 再送では操作本体を実行しないため、実行されたら失敗させる。
 */
async function resend(
  scope: IdempotencyScope,
  { limit = 40, ...options }: FollowUpOptions & { limit?: number } = {},
) {
  const db = new CountingD1Database(env.DB);
  const result = await executeIdempotently(
    new D1IdempotencyResultRepository(drizzle(db)),
    { scope, requestHash: REQUEST_HASH, now: NOW },
    () => Promise.reject(new Error("The operation body must not run on resend.")),
    { dependencies: followUpDependenciesOf(db, options), budget: d1CallBudgetOf(db, limit) },
  );
  return { result, callCount: db.callCount };
}

/**
 * 日次Cronの続きを、1回のWorker実行の分だけ直接進める。
 */
async function runCron(options: FollowUpOptions = {}): Promise<void> {
  const db = new CountingD1Database(env.DB);
  await continueAllFollowUps(followUpDependenciesOf(db, options), d1CallBudgetOf(db), NOW);
}

/**
 * 評価軸を入れ、そのIDを返す。
 */
function insertCriterion(): Promise<string> {
  return insertEvaluationCriterion({ updatedByUserId: actorId });
}

/**
 * 本人の、1つの評価軸を割合1で構成するパッケージへ割合で配る自動分配の設定を入れる。
 */
async function registerSetting(userId: string, percent: string, criterionId: string) {
  const pointPackageId = await insertPointPackage(actorId, [
    { effectiveAt: 0, components: [{ type: "AXIS", id: criterionId, weight: 1 }] },
  ]);
  await insertAutoDistributionSetting({
    userId,
    distributionValue: percent,
    targets: [{ pointPackageId, weight: 1 }],
    effectiveAt: 0,
  });
}

/**
 * AさんがXの評価を持つCさんへ、配る軸Yの受取の30％を配る設定を入れる。
 */
async function insertSimpleDistribution() {
  const x = await insertCriterion();
  const y = await insertCriterion();
  const [a, c] = [await insertUser(), await insertUser()];
  await insertUserEvaluation({ userId: c, criterionId: x, amount: "40" });
  await registerSetting(a, "30", x);
  return { a, c, y };
}

/**
 * 本人へ確定した直接評価の初回行を入れ、行のIDを返す。
 */
function insertEvaluationEntry({
  userId,
  criterionId,
  amount,
  createdAt,
}: {
  userId: string;
  criterionId: string;
  amount: string;
  createdAt: number;
}): Promise<string> {
  return insertLedgerEntry({
    evaluationCriterionId: criterionId,
    deltaAmount: amount,
    evaluationMonth: MONTH,
    createdAt,
    recipientKey: `USER:${userId}`,
    userId,
    receivedAt: createdAt,
  });
}

/**
 * 本人へ確定した直接評価の初回行と、その額の口座を、基準時刻より前の確定日時で入れる。
 */
async function insertUserEvaluation(evaluation: {
  userId: string;
  criterionId: string;
  amount: string;
}): Promise<void> {
  await insertEvaluationEntry({ ...evaluation, createdAt: REFERENCE_AT - 1_000 });
  await insertPointAccount({
    userId: evaluation.userId,
    evaluationCriterionId: evaluation.criterionId,
    balance: evaluation.amount,
    evaluationTotal: evaluation.amount,
  });
}

/**
 * 元取引にする評価の額と確定日時。
 * 確定日時は、指定しなければ基準時刻にする。
 */
interface OriginInput {
  amount: string;
  createdAt?: number;
}

/**
 * 本人への1つの評価軸の評価を元取引として入れ、操作本体の確定と同じく、1つの冪等性の結果と続きの行を登録する。
 * 本人の口座には、元取引の合計を入れる。
 */
async function startOperation(
  userId: string,
  criterionId: string,
  origins: [OriginInput, ...OriginInput[]],
): Promise<{ scope: IdempotencyScope; originIds: string[] }> {
  const insertOrigin = ({ amount, createdAt = REFERENCE_AT }: OriginInput) =>
    insertEvaluationEntry({ userId, criterionId, amount, createdAt });
  const [first, ...rest] = origins;
  const originIds: [string, ...string[]] = [await insertOrigin(first)];
  for (const origin of rest) originIds.push(await insertOrigin(origin));
  const total = String(origins.reduce((sum, { amount }) => sum + Number(amount), 0));
  await insertPointAccount({
    userId,
    evaluationCriterionId: criterionId,
    balance: total,
    evaluationTotal: total,
  });
  const scope: IdempotencyScope = {
    owner: { userId },
    operation: "DIRECT_EVALUATION_COMMIT",
    idempotencyKey: crypto.randomUUID(),
  };
  const db = drizzle(env.DB);
  const { queries } = startLedgerFollowUpQueries(db, {
    scope,
    requestHash: REQUEST_HASH,
    status: 201,
    resultId: originIds[0],
    data: { completion: "INCOMPLETE" },
    committedAt: Math.max(...origins.map(({ createdAt = REFERENCE_AT }) => createdAt)),
    originLedgerEntryIds: originIds,
  });
  await db.batch(queries);
  return { scope, originIds };
}

/**
 * 精算の、期限切れの冪等性の結果を入れる。
 */
async function insertExpiredResult(): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO idempotency_result
      (id, client_id, operation, idempotency_key, request_hash, result_status, result_body, created_at, expires_at, follow_up_pending)
      VALUES ('expired', 'client-1', 'SETTLEMENT_DEBIT', 'expired', ?, 201, '{}', ?, ?, 0)`,
  )
    .bind(REQUEST_HASH, NOW - 2 * DAY_MS, NOW - DAY_MS)
    .run();
}

/**
 * 期限切れの冪等性の結果の件数を返す。
 */
async function expiredResultCount(): Promise<number> {
  return (await env.DB.prepare(
    "SELECT count(*) AS count FROM idempotency_result WHERE expires_at <= ?",
  )
    .bind(NOW)
    .first<number>("count"))!;
}

/**
 * 続きの残る冪等性の結果の件数を返す。
 */
async function pendingResultCount(): Promise<number> {
  return (await env.DB.prepare(
    "SELECT count(*) AS count FROM idempotency_result WHERE follow_up_pending = 1",
  ).first<number>("count"))!;
}

/**
 * 元取引の受取の行の、受取人と増減額を受取人の順に返す。
 */
async function creditsOf(originLedgerEntryId: string) {
  const { results } = await env.DB.prepare(
    `SELECT user_id, delta_amount FROM point_ledger_entry
    WHERE origin_ledger_entry_id = ? AND entry_type = 'DISTRIBUTION_CREDIT'
    ORDER BY user_id`,
  )
    .bind(originLedgerEntryId)
    .all<{ user_id: string; delta_amount: string }>();
  return results;
}

/**
 * 受取の行を、`creditsOf`と同じ受取人の順に並べる。
 */
function byUserId<T extends { user_id: string }>(rows: T[]): T[] {
  return rows.toSorted((left, right) => (left.user_id < right.user_id ? -1 : 1));
}

/**
 * 残っている続きの元取引のIDを、元取引の位置の順に返す。
 */
async function followUpOriginIds(): Promise<string[]> {
  const { results } = await env.DB.prepare(
    "SELECT origin_ledger_entry_id FROM ledger_follow_up ORDER BY reference_at, origin_ledger_entry_id",
  ).all<{ origin_ledger_entry_id: string }>();
  return results.map((row) => row.origin_ledger_entry_id);
}

/**
 * 残っている続きの行の件数を返す。
 */
async function followUpCount(): Promise<number> {
  return (await followUpOriginIds()).length;
}

/**
 * 識別範囲の冪等性の結果の、続きに関わる列をD1から読む。
 */
function storedResultOf(scope: IdempotencyScope) {
  return env.DB.prepare(
    `SELECT result_body, follow_up_pending, expires_at FROM idempotency_result
    WHERE user_id = ? AND operation = ? AND idempotency_key = ?`,
  )
    .bind(
      "userId" in scope.owner ? scope.owner.userId : null,
      scope.operation,
      scope.idempotencyKey,
    )
    .first();
}
