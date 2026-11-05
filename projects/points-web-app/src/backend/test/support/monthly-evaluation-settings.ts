import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { expect } from "vite-plus/test";

import { recipientColumnsOf, recipientKeyOf } from "../../domain/distribution/recipient-key";
import { createIdempotencyResult } from "../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import { startLedgerFollowUpQueries } from "../../infrastructure/db/repositories/d1-ledger-follow-up-queries";
import { insertAdminMember, insertEvaluationCriterion, sendJson } from "./evaluation-criteria";
import { signInAsNewUser } from "./oauth-login";
import { insertLedgerEntry } from "./point-ledger";
import type { TestBrowser } from "./test-browser";

/**
 * 月別評価方式の試算・確定と訂正の契機のテストが共通に使う、評価軸・評価・設定の用意と要求の送信。
 * @see ../../http/routes/monthly-evaluation-setting-routes.worker.test.ts
 * @see ../../usecases/corrections/advance-correction-trigger.worker.test.ts
 */

export const M1 = "2026-08";
export const M2 = "2026-09";
export const PENDING_URL = "https://github.com/pending";
export const PENDING_KEY = recipientKeyOf({ type: "URL", profileUrls: [PENDING_URL] });

/**
 * 試算の応答の`data`。
 */
export interface PreviewData {
  months: {
    evaluationMonth: string;
    current: Record<string, unknown> | null;
    proposed: Record<string, unknown>;
    summary: Record<string, unknown>;
  }[];
  changes: Record<string, unknown>[];
  validationHash: string;
}

/**
 * 確定の応答の`data`。
 */
export interface CommitData {
  settings: Record<string, unknown>[];
  completion: "COMPLETED" | "INCOMPLETE";
  lastCompletedMonth: string | null;
}

/**
 * 付与先の評価軸・代用元の評価軸と、付与先を管理するログインした本人を用意する。
 * 代用元は公開で、操作者は管理しない。
 */
export async function setUpTargetAndSource() {
  const { browser, userId } = await signInAsNewUser();
  const targetId = await insertEvaluationCriterion({ updatedByUserId: userId, name: "付与先" });
  await insertAdminMember(targetId, userId);
  const sourceId = await insertEvaluationCriterion({ updatedByUserId: userId, name: "代用元" });
  return { browser, userId, targetId, sourceId };
}

/**
 * 本人が受け取った直接評価の初回行を入れ、そのIDを返す。
 */
export function insertReceivedEvaluation(
  criterionId: string,
  evaluationMonth: string,
  userId: string,
  amount: string,
  createdAt = Date.now() - 1_000,
): Promise<string> {
  return insertLedgerEntry({
    evaluationCriterionId: criterionId,
    evaluationMonth,
    deltaAmount: amount,
    recipientKey: `USER:${userId}`,
    userId,
    receivedAt: createdAt,
    createdAt,
  });
}

/**
 * 月別設定の行と1つのバージョンを、標準の処理を通さずに入れ、バージョンのIDを返す。
 */
export async function insertSetting(
  criterionId: string,
  evaluationMonth: string,
  actorId: string,
  value: { mode: "DIRECT" } | { mode: "SUBSTITUTION"; sourceId: string; coefficient: string },
): Promise<string> {
  const versionId = createPrefixedId("mesver");
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO monthly_evaluation_setting (target_evaluation_criterion_id, evaluation_month, version, created_at, updated_at)
      VALUES (?, ?, 1, 0, 0)`,
    ).bind(criterionId, evaluationMonth),
    env.DB.prepare(
      `INSERT INTO monthly_evaluation_setting_version
        (id, target_evaluation_criterion_id, evaluation_month, evaluation_mode, source_evaluation_criterion_id,
         coefficient, actor_user_id, request_id, idempotency_key, effective_at, confirmation_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'req_test', ?, 1, '')`,
    ).bind(
      versionId,
      criterionId,
      evaluationMonth,
      value.mode,
      value.mode === "SUBSTITUTION" ? value.sourceId : null,
      value.mode === "SUBSTITUTION" ? value.coefficient : null,
      actorId,
      crypto.randomUUID(),
    ),
  ]);
  return versionId;
}

/**
 * バージョンを契機とする、位置がどの元取引よりも前の未完了の訂正の契機を入れ、そのIDを返す。
 */
export async function insertOpenTrigger(versionId: string): Promise<string> {
  const id = createPrefixedId("ctrg");
  await env.DB.prepare(
    `INSERT INTO correction_trigger (id, kind, monthly_evaluation_setting_version_id, reference_at, created_at)
    VALUES (?, 'MONTHLY_EVALUATION_SETTING', ?, 1, 1)`,
  )
    .bind(id, versionId)
    .run();
  return id;
}

/**
 * 試算を送る。
 */
export function sendPreview(
  browser: TestBrowser,
  targetId: string,
  body: unknown,
): Promise<Response> {
  return sendJson(
    browser,
    "QUERY",
    `/api/v1/evaluation-criteria/${targetId}/monthly-evaluation-settings/preview`,
    body,
  );
}

/**
 * 試算の応答の`data`を返す。
 */
export async function previewData(browser: TestBrowser, targetId: string, body: unknown) {
  const response = await sendPreview(browser, targetId, body);
  expect(response.status).toBe(200);
  return response.json<{ data: PreviewData; meta: Record<string, unknown> }>();
}

/**
 * 確定を、指定した`Idempotency-Key`で送る。
 */
export function sendCommit(
  browser: TestBrowser,
  targetId: string,
  body: unknown,
  idempotencyKey: string,
): Promise<Response> {
  return sendJson(
    browser,
    "PATCH",
    `/api/v1/evaluation-criteria/${targetId}/monthly-evaluation-settings`,
    body,
    { "idempotency-key": idempotencyKey },
  );
}

/**
 * 試算してから、その`validationHash`で確定し、応答と再送の関数を返す。
 */
export async function previewAndCommit(browser: TestBrowser, targetId: string, items: unknown[]) {
  const { data } = await previewData(browser, targetId, { items });
  const idempotencyKey = crypto.randomUUID();
  const send = () =>
    sendCommit(browser, targetId, { items, validationHash: data.validationHash }, idempotencyKey);
  return { response: await send(), send, idempotencyKey, preview: data };
}

/**
 * 付与先の月別設定のバージョンと契機を、適用開始時刻の順にD1から読む。
 */
export async function versionsOf(criterionId: string) {
  const { results } = await env.DB.prepare(
    `SELECT v.id, v.evaluation_month, v.evaluation_mode, v.source_evaluation_criterion_id, v.coefficient,
      v.effective_at, v.confirmation_hash, s.version, t.reference_at AS trigger_reference_at,
      t.corrections_completed_at AS trigger_corrections_completed_at, t.completed_at AS trigger_completed_at
    FROM monthly_evaluation_setting_version AS v
    JOIN monthly_evaluation_setting AS s
      ON s.target_evaluation_criterion_id = v.target_evaluation_criterion_id AND s.evaluation_month = v.evaluation_month
    LEFT JOIN correction_trigger AS t ON t.monthly_evaluation_setting_version_id = v.id
    WHERE v.target_evaluation_criterion_id = ?
    ORDER BY v.effective_at`,
  )
    .bind(criterionId)
    .all<Record<string, unknown>>();
  return results;
}

/**
 * 操作者の確定の、冪等性の結果の行をD1から読む。
 */
export function storedResultOf(userId: string, idempotencyKey: string) {
  return env.DB.prepare(
    `SELECT id, follow_up_pending, input_pending, expires_at FROM idempotency_result
    WHERE user_id = ? AND operation = 'MONTHLY_EVALUATION_SETTING_COMMIT' AND idempotency_key = ?`,
  )
    .bind(userId, idempotencyKey)
    .first<{
      id: string;
      follow_up_pending: number;
      input_pending: number;
      expires_at: number | null;
    }>();
}

/**
 * 代用評価の1か月の入力を作る。
 */
export function substitutionItem(sourceId: string, evaluationMonth = M2, coefficient = "0.5") {
  return {
    evaluationMonth,
    evaluationMode: "SUBSTITUTION",
    sourceEvaluationCriterionId: sourceId,
    coefficient,
    expectedVersion: null,
  };
}

/**
 * 直接評価の1か月の入力を作る。
 */
export function directItem(evaluationMonth = M1, expectedVersion: number | null = null) {
  return { evaluationMonth, evaluationMode: "DIRECT", expectedVersion };
}

/**
 * 本人が決まっていない宛先（URL候補`PENDING_URL`）への直接評価の初回行を入れ、そのIDを返す。
 */
export function insertPendingEvaluation(
  criterionId: string,
  evaluationMonth: string,
  amount: string,
  createdAt = Date.now() - 1_000,
): Promise<string> {
  return insertLedgerEntry({
    evaluationCriterionId: criterionId,
    evaluationMonth,
    deltaAmount: amount,
    recipientKey: PENDING_KEY,
    ...recipientColumnsOf(PENDING_KEY, createdAt),
    createdAt,
  });
}

/**
 * 元評価から受取先への分配の受取の行を、標準の処理を通さずに入れる。
 * 本人への受取は受領済みにし、本人が決まっていない宛先への受取は宛先の列を持つ。
 */
export function insertSourceCredit({
  criterionId,
  evaluationMonth,
  originLedgerEntryId,
  recipientKey,
  amount,
}: {
  criterionId: string;
  evaluationMonth: string;
  originLedgerEntryId: string;
  recipientKey: string;
  amount: string;
}): Promise<string> {
  const createdAt = Date.now() - 1_000;
  return insertLedgerEntry({
    evaluationCriterionId: criterionId,
    entryType: "DISTRIBUTION_CREDIT",
    evaluationMonth,
    deltaAmount: amount,
    originLedgerEntryId,
    parentLedgerEntryId: originLedgerEntryId,
    recipientKey,
    ...recipientColumnsOf(recipientKey, createdAt),
    createdAt,
  });
}

/**
 * 元取引の初回の分配が残っている状態を、本人の冪等性の結果と続きの行で入れる。
 */
export async function insertPendingFollowUp(
  userId: string,
  originLedgerEntryIds: [string, ...string[]],
): Promise<void> {
  const db = drizzle(env.DB);
  const result = createIdempotencyResult({
    scope: {
      owner: { userId },
      operation: "DIRECT_EVALUATION_COMMIT",
      idempotencyKey: crypto.randomUUID(),
    },
    requestHash: "0".repeat(64),
    status: 201,
    resultId: originLedgerEntryIds[0],
    data: { completion: "INCOMPLETE" },
    committedAt: Date.now(),
    followUpPending: true,
    inputPending: false,
  });
  await db.batch(startLedgerFollowUpQueries(db, { result, originLedgerEntryIds }));
}

/**
 * 元取引の初回の分配を終えた状態にするため、続きの行を消す。
 */
export async function finishPendingFollowUps(
  originLedgerEntryIds: readonly string[],
): Promise<void> {
  await env.DB.prepare(
    "DELETE FROM ledger_follow_up WHERE origin_ledger_entry_id IN (SELECT value FROM json_each(?))",
  )
    .bind(JSON.stringify(originLedgerEntryIds))
    .run();
}

/**
 * 前のテストが残した未完了の契機を完了にする。
 * 位置が前の未完了の契機は、後の契機の組の作成と日次Cronの予算に関わるため、テストごとに残さない。
 */
export async function closeOpenCorrectionTriggers(): Promise<void> {
  await env.DB.prepare(
    "UPDATE correction_trigger SET completed_at = 0 WHERE completed_at IS NULL",
  ).run();
}
