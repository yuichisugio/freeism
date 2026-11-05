import { env } from "cloudflare:workers";

import type { TestBrowser } from "./test-browser";

let idempotencyKeyCount = 0;

/**
 * JSONの本文を、指定したメソッドとヘッダーで送る。
 */
export function sendJson(
  browser: TestBrowser,
  method: "QUERY" | "POST" | "PATCH" | "PUT",
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return browser.fetch(path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

/**
 * 評価軸の作成を、毎回違う`Idempotency-Key`で送る。
 */
export function postEvaluationCriterion(browser: TestBrowser, body: unknown): Promise<Response> {
  idempotencyKeyCount += 1;
  return sendJson(browser, "POST", "/api/v1/evaluation-criteria", body, {
    "idempotency-key": `criterion-key-${idempotencyKeyCount}`,
  });
}

/**
 * ログインした本人を管理者とする評価軸をAPIで作り、そのIDを返す。
 * 指定しない項目は、作成の初期値にする。
 */
export async function createEvaluationCriterion(
  browser: TestBrowser,
  settings: Record<string, unknown> = {},
): Promise<string> {
  const response = await postEvaluationCriterion(browser, {
    name: "テストの評価軸",
    description: "テスト用の説明",
    ...settings,
  });
  const { data } = await response.json<{ data: { id: string } }>();
  return data.id;
}

/**
 * 評価軸を、標準の処理を通さずにD1へ入れ、そのIDを返す。
 * 指定しない項目は、公開・利用中・本人の取り分から配る方式・最小単位1にする。
 * `minimumUnits`は古い順の最小単位とし、i番目をUnixミリ秒iから適用するバージョンにする。
 * 評価軸の並び順を確かめるため、IDを指定できる。
 */
export async function insertEvaluationCriterion({
  id = `criterion_${crypto.randomUUID()}`,
  name = "テストの評価軸",
  status = "ACTIVE",
  isPublic = true,
  autoDistributionMode = "OWN_SHARE",
  minimumUnits = ["1"],
  updatedByUserId,
}: {
  id?: string;
  name?: string;
  status?: "ACTIVE" | "INACTIVE";
  isPublic?: boolean;
  autoDistributionMode?: "OWN_SHARE" | "ADDITIONAL_ISSUANCE";
  minimumUnits?: string[];
  updatedByUserId: string;
}): Promise<string> {
  const organizationId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO organization (id, name, slug, created_at) VALUES (?1, 'evaluation-criterion', 'evaluation-criterion-' || ?1, 0)",
    ).bind(organizationId),
    env.DB.prepare(
      `INSERT INTO evaluation_criterion (id, organization_id, name, description, status, is_public, updated_by_user_id, created_at, updated_at)
      VALUES (?, ?, ?, '説明', ?, ?, ?, 0, 0)`,
    ).bind(id, organizationId, name, status, isPublic ? 1 : 0, updatedByUserId),
    ...minimumUnits.map((minimumUnit, effectiveAt) =>
      env.DB.prepare(
        `INSERT INTO evaluation_criterion_version (id, evaluation_criterion_id, auto_distribution_mode, minimum_unit, status, effective_at)
        VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(
        `ecver_${crypto.randomUUID()}`,
        id,
        autoDistributionMode,
        minimumUnit,
        status,
        effectiveAt,
      ),
    ),
  ]);
  return id;
}

/**
 * 評価軸の最小単位を、より新しいバージョンで変え、評価軸の`version`を上げる。
 */
export async function changeMinimumUnit(criterionId: string, minimumUnit: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO evaluation_criterion_version (id, evaluation_criterion_id, auto_distribution_mode, minimum_unit, status, effective_at)
      VALUES (?, ?, 'OWN_SHARE', ?, 'ACTIVE', ?)`,
    ).bind(`ecver_${crypto.randomUUID()}`, criterionId, minimumUnit, Date.now()),
    env.DB.prepare("UPDATE evaluation_criterion SET version = version + 1 WHERE id = ?").bind(
      criterionId,
    ),
  ]);
}

/**
 * 評価軸のOrganizationのIDをD1から読む。
 */
export async function organizationIdOf(evaluationCriterionId: string): Promise<string> {
  const organizationId = await env.DB.prepare(
    "SELECT organization_id FROM evaluation_criterion WHERE id = ?",
  )
    .bind(evaluationCriterionId)
    .first<string>("organization_id");
  return organizationId!;
}

/**
 * 評価軸の管理者所属を、標準の処理を通さずにD1へ入れる。
 * `addedAt`で追加日時を指定する。
 */
export async function insertAdminMember(
  evaluationCriterionId: string,
  userId: string,
  addedAt = Date.now(),
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'evaluationCriterionAdmin', ?)",
  )
    .bind(crypto.randomUUID(), await organizationIdOf(evaluationCriterionId), userId, addedAt)
    .run();
}

/**
 * 評価軸の管理者のユーザーIDを、追加日時の古い順にD1から読む。
 */
export async function adminUserIdsOf(evaluationCriterionId: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    "SELECT user_id FROM member WHERE organization_id = ? ORDER BY created_at, user_id",
  )
    .bind(await organizationIdOf(evaluationCriterionId))
    .all<{ user_id: string }>();
  return results.map((row) => row.user_id);
}
