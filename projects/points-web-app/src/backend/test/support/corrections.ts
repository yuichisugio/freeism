import BigNumber from "bignumber.js";
import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { expect } from "vite-plus/test";

import { recipientColumnsOf } from "../../domain/distribution/recipient-key";
import { createIdempotencyResult } from "../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import { formatTicks, toTicks } from "../../domain/money/amount-ticks";
import { planAccountChanges } from "../../domain/points/point-account-plan";
import type { NewLedgerEntry } from "../../domain/points/point-ledger-entry";
import { CountingD1Database, d1CallBudgetOf } from "../../infrastructure/db/counting-d1-database";
import { D1CorrectionTriggerRepository } from "../../infrastructure/db/repositories/d1-correction-trigger-repository";
import { D1DistributionRepository } from "../../infrastructure/db/repositories/d1-distribution-repository";
import { startLedgerFollowUpQueries } from "../../infrastructure/db/repositories/d1-ledger-follow-up-queries";
import {
  findPointAccountStates,
  pointLedgerCommitQueries,
} from "../../infrastructure/db/repositories/d1-point-ledger-queries";
import { D1PointPackageRepository } from "../../infrastructure/db/repositories/d1-point-package-repository";
import { advanceCorrectionTrigger } from "../../usecases/corrections/advance-correction-trigger";
import {
  advanceDistribution,
  type AdvanceDistributionDependencies,
  type DistributionCompletion,
  ledgerReflectionOf,
} from "../../usecases/distribution/advance-distribution";
import type { LogEntry } from "../../usecases/ports/log-writer";
import { insertAutoDistributionSetting } from "./auto-distribution";
import { type CommitData, M2, previewData, sendCommit } from "./monthly-evaluation-settings";
import { insertPointPackage } from "./point-packages";
import type { TestBrowser } from "./test-browser";
import worker from "./worker-entry";

/**
 * 訂正の契機と分配のエンジンを直接動かすテストが共通に使う、評価の登録・エンジンの実行・D1の読み出し。
 * @see ../../usecases/corrections/advance-correction-trigger.worker.test.ts
 * @see ../../usecases/corrections/advance-origin-correction.worker.test.ts
 */

/**
 * エンジンが書いた構造化ログ。
 * テストごとに`clearLogEntries`で空にする。
 */
export const logEntries: LogEntry[] = [];

/**
 * 構造化ログを空にする。
 */
export function clearLogEntries(): void {
  logEntries.length = 0;
}

/**
 * 分配のエンジンの依存を、指定したD1で作る。
 */
export function distributionDependenciesOf(db: D1Database): AdvanceDistributionDependencies {
  const database = drizzle(db);
  return {
    distributions: new D1DistributionRepository(database),
    pointPackages: new D1PointPackageRepository(database),
    logWriter: { write: (entry) => logEntries.push(entry), audit: () => {} },
    logContext: { environment: "local" },
  };
}

/**
 * 契機を、指定したD1の呼び出しの上限の1回のWorker実行の分だけ直接進める。
 * `db`を渡すと、そのD1（失敗を差し込むD1など）を呼び出しを数えるD1で包んで使う。
 */
export function advanceTriggerWithin(triggerId: string, limit: number, db: D1Database = env.DB) {
  const counting = new CountingD1Database(db);
  return advanceCorrectionTrigger(
    {
      dependencies: distributionDependenciesOf(counting),
      corrections: new D1CorrectionTriggerRepository(drizzle(counting)),
      clock: Date.now,
    },
    triggerId,
    d1CallBudgetOf(counting, limit),
    Date.now(),
  );
}

/**
 * 元取引の分配を、指定したD1の呼び出しの上限の1回のWorker実行の分だけ直接進める。
 */
export function advanceDistributionWithin(originLedgerEntryId: string, limit?: number) {
  const db = new CountingD1Database(env.DB);
  return advanceDistribution(
    distributionDependenciesOf(db),
    { originLedgerEntryId },
    d1CallBudgetOf(db, limit),
    Date.now(),
  );
}

/**
 * 日次Cronを、今の時刻で1回実行する。
 */
export async function runCron(): Promise<void> {
  await worker.scheduled(createScheduledController({ scheduledTime: Date.now() }), env);
}

/**
 * 本人の、受け取った額の割合（`fixedAmount`を指定すれば固定額）を配る自動分配の設定を、軸を割合1ずつで構成するパッケージで入れる。
 * 指定しない割合は50％、適用開始時刻は0とする。
 */
export async function registerSetting(
  actorId: string,
  userId: string,
  criterionIds: string[],
  {
    percent = "50",
    fixedAmount,
    effectiveAt = 0,
  }: { percent?: string; fixedAmount?: string; effectiveAt?: number } = {},
): Promise<void> {
  const pointPackageId = await insertPointPackage(actorId, [
    {
      effectiveAt: 0,
      components: criterionIds.map((id) => ({ type: "AXIS" as const, id, weight: 1 })),
    },
  ]);
  await insertAutoDistributionSetting({
    userId,
    ...(fixedAmount === undefined
      ? { distributionValue: percent }
      : { distributionBasis: "FIXED_AMOUNT", distributionValue: fixedAmount }),
    targets: [{ pointPackageId, weight: 1 }],
    effectiveAt,
  });
}

/**
 * 位置がどの元取引・契機よりも後の、新しい元取引の確定日時を返す。
 * 今の時刻より前の位置があれば、その1ms後とする。
 */
export async function nextPositionAt(): Promise<number> {
  const latest = await env.DB.prepare(
    `SELECT max(
      (SELECT coalesce(max(created_at), 0) FROM point_ledger_entry WHERE id = origin_ledger_entry_id),
      (SELECT coalesce(max(reference_at), 0) FROM correction_trigger)
    ) AS latest`,
  ).first<number>("latest");
  return Math.max(Date.now(), latest! + 1);
}

/**
 * 直接評価の登録と同じく、本人`userId`が登録した評価の初回行と口座を確定し、続きの行を登録する。
 * 評価の宛先は、指定しなければ本人とし、`recipientKey`を指定すれば本人が決まっていないその宛先とする。
 * `distributes`なら、続けて分配のエンジンを全段階を確定するまで（最大5回）進め、その結果を返す。
 * 確定日時は、指定しなければ`nextPositionAt`とする。
 */
export async function registerEvaluation({
  criterionId,
  evaluationMonth,
  userId,
  recipientKey = `USER:${userId}`,
  amount,
  createdAt,
  distributes = true,
}: {
  criterionId: string;
  evaluationMonth: string;
  userId: string;
  recipientKey?: string;
  amount: string;
  createdAt?: number;
  distributes?: boolean;
}): Promise<{ id: string; completion: DistributionCompletion }> {
  const db = drizzle(env.DB);
  const committedAt = createdAt ?? (await nextPositionAt());
  const id = createPrefixedId("ledger");
  const entry: NewLedgerEntry = {
    id,
    entryType: "DIRECT_EVALUATION",
    evaluationCriterionId: criterionId,
    deltaAmount: new BigNumber(amount),
    affectsEvaluationTotal: true,
    evaluationMonth,
    originLedgerEntryId: id,
    targetLedgerEntryId: id,
    recipientKey,
    ...recipientColumnsOf(recipientKey, committedAt),
  };
  const reflections = ledgerReflectionOf(entry);
  const plan = planAccountChanges(await findPointAccountStates(db, reflections), reflections);
  if (!plan.ok) throw new Error(plan.reason);
  const result = createIdempotencyResult({
    scope: {
      owner: { userId },
      operation: "DIRECT_EVALUATION_COMMIT",
      idempotencyKey: crypto.randomUUID(),
    },
    requestHash: "0".repeat(64),
    status: 201,
    resultId: id,
    data: { completion: "INCOMPLETE" },
    committedAt,
    followUpPending: true,
    inputPending: false,
  });
  // 続きの行は初回行から写すため、初回行の後に入れる。
  const [first, ...rest] = [
    ...pointLedgerCommitQueries(db, {
      now: committedAt,
      entries: [entry],
      accountWrites: plan.writes,
    }),
    ...startLedgerFollowUpQueries(db, { result, originLedgerEntryIds: [id] }),
  ];
  await db.batch([first!, ...rest]);
  let completion: DistributionCompletion = "INCOMPLETE";
  for (let attempt = 0; distributes && attempt < 5 && completion === "INCOMPLETE"; attempt += 1) {
    completion = await advanceDistributionWithin(id);
  }
  return { id, completion };
}

/**
 * 試算してから確定し、完了するまで（最大20回）同じキーの再送と日次Cronを繰り返して、最後の応答の`data`を返す。
 */
export async function commitUntilCompleted(
  browser: TestBrowser,
  targetId: string,
  items: unknown[],
): Promise<CommitData> {
  const { data: preview } = await previewData(browser, targetId, { items });
  const idempotencyKey = crypto.randomUUID();
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await sendCommit(
      browser,
      targetId,
      { items, validationHash: preview.validationHash },
      idempotencyKey,
    );
    expect([200, 201]).toContain(response.status);
    const { data } = await response.json<{ data: CommitData }>();
    if (data.completion === "COMPLETED") return data;
    await runCron();
  }
  throw new Error("The commit did not complete.");
}

/**
 * 元評価から、本人が決まっていない別々の宛先へ1ずつの分配の受取の行を、件数分まとめて入れる。
 * 宛先のURL候補は、受取先キーの順と入れた順がそろうよう、連番を0埋めにする。
 */
export async function insertUnclaimedCredits(
  criterionId: string,
  originLedgerEntryId: string,
  count: number,
): Promise<void> {
  await env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ?3 - 1),
    credits(id, url) AS (
      SELECT 'ledger_bulk-' || ?4 || '-' || printf('%04d', i), 'https://bulk.example/' || ?4 || '/' || printf('%04d', i) FROM n
    )
    INSERT INTO point_ledger_entry
      (id, entry_type, evaluation_criterion_id, delta_amount, affects_evaluation_total, evaluation_month, created_at,
       origin_ledger_entry_id, target_ledger_entry_id, parent_ledger_entry_id, recipient_key, recipient_type, recipient_profile_urls)
    SELECT id, 'DISTRIBUTION_CREDIT', ?1, '1', 1, ?5, ?6, ?2, id, ?2, 'URL:' || json_array(url), 'URL', json_array(url)
    FROM credits`,
  )
    .bind(criterionId, originLedgerEntryId, count, crypto.randomUUID(), M2, Date.now() - 1_000)
    .run();
}

/**
 * 月別設定のバージョンの契機のIDをD1から読む。
 */
export async function triggerIdOf(versionId: string): Promise<string> {
  return (await env.DB.prepare(
    "SELECT id FROM correction_trigger WHERE monthly_evaluation_setting_version_id = ?",
  )
    .bind(versionId)
    .first<string>("id"))!;
}

/**
 * 本人と評価軸の口座の残高と累計評価額をD1から読む。
 */
export function accountOf(userId: string, evaluationCriterionId: string) {
  return env.DB.prepare(
    "SELECT balance, evaluation_total FROM point_account WHERE user_id = ? AND evaluation_criterion_id = ?",
  )
    .bind(userId, evaluationCriterionId)
    .first();
}

/**
 * 元取引の分配の受取の初回行を、`分配元の受取先キー>受取先キー=額`の形で並べて読む。
 */
export async function creditsOf(originLedgerEntryId: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `SELECT parent.recipient_key AS from_key, credit.recipient_key AS to_key, credit.delta_amount
    FROM point_ledger_entry AS credit
    JOIN point_ledger_entry AS parent ON parent.id = credit.parent_ledger_entry_id
    WHERE credit.origin_ledger_entry_id = ? AND credit.entry_type = 'DISTRIBUTION_CREDIT'
      AND credit.id = credit.target_ledger_entry_id`,
  )
    .bind(originLedgerEntryId)
    .all<{ from_key: string; to_key: string; delta_amount: string }>();
  return results
    .map(({ from_key, to_key, delta_amount }) => `${from_key}>${to_key}=${delta_amount}`)
    .toSorted();
}

/**
 * 元取引の対象（根・引き落とし・受取・不成立）ごとの今の額を、`種別 分配元の受取先キー>受取先キー=額`の形で並べて読む。
 * 根は分配元を`-`とし、今の額は初回行と訂正の行の合計とする。
 */
export async function currentTargetsOf(originLedgerEntryId: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `SELECT target.entry_type, coalesce(parent.recipient_key, '-') AS from_key, target.recipient_key AS to_key,
      json_group_array(row.delta_amount) AS amounts
    FROM point_ledger_entry AS target
    JOIN point_ledger_entry AS row ON row.target_ledger_entry_id = target.id
    LEFT JOIN point_ledger_entry AS parent ON parent.id = target.parent_ledger_entry_id
    WHERE target.origin_ledger_entry_id = ? AND target.id = target.target_ledger_entry_id
    GROUP BY target.id`,
  )
    .bind(originLedgerEntryId)
    .all<{ entry_type: string; from_key: string; to_key: string; amounts: string }>();
  return results
    .map(
      ({ entry_type, from_key, to_key, amounts }) =>
        `${entry_type} ${from_key}>${to_key}=${formatTicks(
          (JSON.parse(amounts) as string[]).reduce((sum, amount) => sum + toTicks(amount), 0n),
        )}`,
    )
    .toSorted();
}

/**
 * 契機が書いた訂正の行を、`種別 受取先キー=差額`の形で並べて読む。
 */
export async function correctionRowsOf(triggerId: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `SELECT entry_type, recipient_key, delta_amount FROM point_ledger_entry WHERE correction_trigger_id = ?`,
  )
    .bind(triggerId)
    .all<{ entry_type: string; recipient_key: string; delta_amount: string }>();
  return results
    .map(
      ({ entry_type, recipient_key, delta_amount }) =>
        `${entry_type} ${recipient_key}=${delta_amount}`,
    )
    .toSorted();
}

/**
 * 契機の閉包・カーソル・段階の完了をD1から読む。
 */
export function triggerStateOf(triggerId: string) {
  return env.DB.prepare(
    `SELECT closure, sweep_reference_at, sweep_origin_ledger_entry_id, corrections_completed_at, completed_at
    FROM correction_trigger WHERE id = ?`,
  )
    .bind(triggerId)
    .first<{
      closure: string | null;
      sweep_reference_at: number | null;
      sweep_origin_ledger_entry_id: string | null;
      corrections_completed_at: number | null;
      completed_at: number | null;
    }>();
}
