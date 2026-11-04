import { env } from "cloudflare:workers";

import { sendJson } from "./evaluation-criteria";
import type { TestBrowser } from "./test-browser";

let idempotencyKeyCount = 0;

/**
 * パッケージの作成を、毎回違う`Idempotency-Key`で送る。
 */
export function postPointPackage(browser: TestBrowser, body: unknown): Promise<Response> {
  idempotencyKeyCount += 1;
  return sendJson(browser, "POST", "/api/v1/point-packages", body, {
    "idempotency-key": `package-key-${idempotencyKeyCount}`,
  });
}

/**
 * 評価軸の構成要素を作る。
 */
export function axisOf(evaluationCriterionId: string, weight = 1) {
  return { type: "AXIS", evaluationCriterionId, weight };
}

/**
 * 子パッケージの構成要素を作る。
 */
export function packageOf(pointPackageId: string, weight = 1) {
  return { type: "PACKAGE", pointPackageId, weight };
}

/**
 * ログインした本人を管理者とするパッケージをAPIで作り、そのIDを返す。
 * 指定しない項目は、作成の初期値にする。
 */
export async function createPointPackage(
  browser: TestBrowser,
  components: unknown[],
  settings: Record<string, unknown> = {},
): Promise<string> {
  const response = await postPointPackage(browser, {
    name: "テストのパッケージ",
    components,
    ...settings,
  });
  const { data } = await response.json<{ data: { id: string } }>();
  return data.id;
}

/**
 * パッケージのOrganizationのIDをD1から読む。
 */
export async function packageOrganizationIdOf(pointPackageId: string): Promise<string> {
  const organizationId = await env.DB.prepare(
    "SELECT organization_id FROM point_package WHERE id = ?",
  )
    .bind(pointPackageId)
    .first<string>("organization_id");
  return organizationId!;
}

/**
 * パッケージの管理者所属を、標準の処理を通さずにD1へ入れる。
 */
export async function insertPackageAdminMember(
  pointPackageId: string,
  userId: string,
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'packageAdmin', ?)",
  )
    .bind(crypto.randomUUID(), await packageOrganizationIdOf(pointPackageId), userId, Date.now())
    .run();
}

/**
 * 公開の評価軸を、指定した件数だけ標準の処理を通さずにD1へ入れ、そのIDを返す。
 * 展開の構成行の上限を確かめるため、多くの軸を1回の問い合わせで用意する。
 */
export async function insertPublicAxes(userId: string, count: number): Promise<string[]> {
  const prefix = crypto.randomUUID();
  const sequence = `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${count - 1})`;
  await env.DB.batch([
    env.DB.prepare(
      `${sequence} INSERT INTO organization (id, name, slug, created_at)
      SELECT ?1 || '-' || i, 'evaluation-criterion', 'evaluation-criterion-' || ?1 || '-' || i, 0 FROM n`,
    ).bind(prefix),
    env.DB.prepare(
      `${sequence} INSERT INTO evaluation_criterion (id, organization_id, name, description, status, is_public, updated_by_user_id, created_at, updated_at)
      SELECT ?1 || '-' || i, ?1 || '-' || i, '大量の軸', '説明', 'ACTIVE', 1, ?2, 0, 0 FROM n`,
    ).bind(prefix, userId),
    env.DB.prepare(
      `${sequence} INSERT INTO evaluation_criterion_version (id, evaluation_criterion_id, auto_distribution_mode, minimum_unit, status, effective_at)
      SELECT 'ecver_' || ?1 || '-' || i, ?1 || '-' || i, 'OWN_SHARE', '1', 'ACTIVE', 0 FROM n`,
    ).bind(prefix),
  ]);
  return Array.from({ length: count }, (_, index) => `${prefix}-${index}`);
}

/**
 * 指定した評価軸を割合1で構成する公開のパッケージを、標準の処理を通さずにD1へ入れ、そのIDを返す。
 * 本文の容量の上限を超える件数の構成を用意するために使う。
 * 最初のバージョンの適用開始時刻は0とする。
 */
export async function insertPublicPackage(
  userId: string,
  evaluationCriterionIds: string[],
): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO organization (id, name, slug, created_at) VALUES (?1, 'point-package', 'point-package-' || ?1, 0)",
    ).bind(id),
    env.DB.prepare(
      "INSERT INTO point_package (id, organization_id, name, status, is_public, updated_by_user_id, created_at, updated_at) VALUES (?1, ?1, '大量の構成', 'ACTIVE', 1, ?2, 0, 0)",
    ).bind(id, userId),
  ]);
  await insertAxisVersion(id, evaluationCriterionIds, 0);
  return id;
}

/**
 * 評価軸か子パッケージを、指定した割合で構成するパッケージを、標準の処理を通さずにD1へ入れ、そのIDを返す。
 * `versions`は、適用開始時刻ごとの利用状態と構成とする。
 * 子パッケージや割合の違う構成、基準時刻の前後のバージョンを用意するために使う。
 */
export async function insertPointPackage(
  userId: string,
  versions: {
    effectiveAt: number;
    status?: "ACTIVE" | "INACTIVE";
    components: { type: "AXIS" | "PACKAGE"; id: string; weight: number }[];
  }[],
): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO organization (id, name, slug, created_at) VALUES (?1, 'point-package', 'point-package-' || ?1, 0)",
    ).bind(id),
    env.DB.prepare(
      "INSERT INTO point_package (id, organization_id, name, status, is_public, updated_by_user_id, created_at, updated_at) VALUES (?1, ?1, 'テストのパッケージ', 'ACTIVE', 1, ?2, 0, 0)",
    ).bind(id, userId),
    ...versions.flatMap(({ effectiveAt, status = "ACTIVE", components }) => {
      const versionId = `pkgver_${crypto.randomUUID()}`;
      return [
        env.DB.prepare(
          "INSERT INTO point_package_version (id, point_package_id, status, effective_at) VALUES (?, ?, ?, ?)",
        ).bind(versionId, id, status, effectiveAt),
        env.DB.prepare(
          `INSERT INTO point_package_component_version (id, point_package_version_id, component_type, evaluation_criterion_id, child_point_package_id, weight, display_order)
          SELECT 'pkgcmp_' || ?1 || '-' || key, ?1, value ->> '$.type',
            CASE value ->> '$.type' WHEN 'AXIS' THEN value ->> '$.id' END,
            CASE value ->> '$.type' WHEN 'PACKAGE' THEN value ->> '$.id' END,
            value ->> '$.weight', key
          FROM json_each(?2)`,
        ).bind(versionId, JSON.stringify(components)),
      ];
    }),
  ]);
  return id;
}

/**
 * パッケージに、指定した評価軸を割合1で構成するバージョンを、標準の処理を通さずにD1へ入れる。
 * 子パッケージの更新が確定した後の状態や、過去の時刻のバージョンを用意するために使う。
 */
export async function insertAxisVersion(
  pointPackageId: string,
  evaluationCriterionIds: string[],
  effectiveAt: number,
  status: "ACTIVE" | "INACTIVE" = "ACTIVE",
): Promise<void> {
  const versionId = `pkgver_${crypto.randomUUID()}`;
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO point_package_version (id, point_package_id, status, effective_at) VALUES (?, ?, ?, ?)",
    ).bind(versionId, pointPackageId, status, effectiveAt),
    env.DB.prepare(
      `INSERT INTO point_package_component_version (id, point_package_version_id, component_type, evaluation_criterion_id, weight, display_order)
      SELECT 'pkgcmp_' || ?1 || '-' || key, ?1, 'AXIS', value, 1, key FROM json_each(?2)`,
    ).bind(versionId, JSON.stringify(evaluationCriterionIds)),
  ]);
}
