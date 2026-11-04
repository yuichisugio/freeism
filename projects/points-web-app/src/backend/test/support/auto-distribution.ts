import { env } from "cloudflare:workers";

import { sendJson } from "./evaluation-criteria";
import type { TestBrowser } from "./test-browser";

/**
 * 本人の公式パッケージ・自動分配の設定の保存を送る。
 */
export function putAutoDistributionSetting(browser: TestBrowser, body: unknown): Promise<Response> {
  return sendJson(browser, "PUT", "/api/v1/me/auto-distribution-setting", body);
}

/**
 * 本人の自動分配設定のバージョンと登録を、標準の処理を通さずにD1へ入れる。
 * 過去の適用開始時刻のバージョンや、計算に使う設定を直接用意するために使う。
 * 指定しない項目は、有効・割合で配る設定にする。
 */
export async function insertAutoDistributionSetting({
  userId,
  enabled = true,
  distributionBasis = "PERCENT",
  distributionValue,
  targets,
  effectiveAt,
}: {
  userId: string;
  enabled?: boolean;
  distributionBasis?: "PERCENT" | "FIXED_AMOUNT";
  distributionValue: string;
  targets: { pointPackageId: string; weight: number }[];
  effectiveAt: number;
}): Promise<void> {
  const versionId = `adver_${crypto.randomUUID()}`;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO auto_distribution_setting_version (id, user_id, enabled, distribution_basis, distribution_value, effective_at)
      VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(versionId, userId, enabled ? 1 : 0, distributionBasis, distributionValue, effectiveAt),
    env.DB.prepare(
      `INSERT INTO auto_distribution_target_version (auto_distribution_setting_version_id, point_package_id, weight, display_order)
      SELECT ?1, value ->> '$.pointPackageId', value ->> '$.weight', key FROM json_each(?2)`,
    ).bind(versionId, JSON.stringify(targets)),
  ]);
}

/**
 * 本人の自動分配設定のバージョンと、その登録を表示順にD1から読む。
 * バージョンは適用開始時刻の順に並べる。
 */
export async function findAutoDistributionVersions(userId: string) {
  const { results: versions } = await env.DB.prepare(
    `SELECT id, enabled, distribution_basis, distribution_value, effective_at
    FROM auto_distribution_setting_version WHERE user_id = ? ORDER BY effective_at`,
  )
    .bind(userId)
    .all<{ id: string; effective_at: number }>();
  return Promise.all(
    versions.map(async (version) => {
      const { results: targets } = await env.DB.prepare(
        `SELECT point_package_id, weight, display_order FROM auto_distribution_target_version
        WHERE auto_distribution_setting_version_id = ? ORDER BY display_order`,
      )
        .bind(version.id)
        .all();
      return { ...version, targets };
    }),
  );
}
