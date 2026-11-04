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
