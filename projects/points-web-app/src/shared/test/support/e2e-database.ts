import { resolve } from "node:path";

import { betterAuth } from "better-auth/minimal";
import { type TestCookie, testUtils } from "better-auth/plugins";
import { getPlatformProxy } from "wrangler";

import { createAuth } from "../../../backend/infrastructure/auth/auth";
import { TEST_SECRETS } from "../../../backend/test/support/test-secrets";
import { BUILT_WORKER_CONFIG, E2E_STATE_DIRECTORY } from "./e2e-server";

/**
 * E2Eの前提のデータを、E2EのWorkerと同じD1へ入れる操作。
 */
export interface E2EDatabase {
  insertUser(): Promise<string>;
  sessionCookies(userId: string): Promise<TestCookie[]>;
  insertEvaluationCriterion(seed: {
    name: string;
    minimumUnit: string;
    updatedByUserId: string;
  }): Promise<string>;
  insertExchangeRate(sourceId: string, targetId: string, multiplier: string): Promise<void>;
  insertPointAccount(userId: string, evaluationCriterionId: string, balance: string): Promise<void>;
  insertAnnouncement(userId: string, title: string): Promise<void>;
  dispose(): Promise<void>;
}

// --------------------------------------------------

/**
 * E2EのWorkerと同じ保存先のD1を開き、前提のデータを入れる操作を返す。
 * D1へは、Wranglerの`getPlatformProxy()`でNode.jsから接続する。
 * Sessionは、テスト専用の認証インスタンスに加えたBetter AuthのTest Utilsで作る。
 * Test UtilsはこのPlaywrightのプロセスだけで使い、Workerの認証設定には入れない。
 * @see ../../../backend/test/integration/worker-bundle.test.ts
 * @see https://better-auth.com/docs/plugins/test-utils
 */
export async function openE2EDatabase(): Promise<E2EDatabase> {
  const proxy = await getPlatformProxy<Env>({
    configPath: BUILT_WORKER_CONFIG,
    persist: { path: resolve(E2E_STATE_DIRECTORY, "v3") },
  });
  // E2EのWorkerと同じsecretで署名する。
  // `APP_ORIGIN`はビルドしたローカルの値のままとし、ポートだけが違うためCookieの属性は変わらない。
  const env = { ...proxy.env, ...TEST_SECRETS };
  const db = env.DB;
  const testHelpers = (await createTestAuth(env).$context).test;

  return {
    async insertUser() {
      const id = crypto.randomUUID();
      await db
        .prepare(
          "INSERT INTO user (id, name, email, role) VALUES (?1, '仮ユーザー', ?1 || '@users.points.invalid', 'user')",
        )
        .bind(id)
        .run();
      return id;
    },

    sessionCookies(userId) {
      return testHelpers.getCookies({ userId });
    },

    async insertEvaluationCriterion({ name, minimumUnit, updatedByUserId }) {
      const id = `criterion_${crypto.randomUUID()}`;
      const organizationId = crypto.randomUUID();
      await db.batch([
        db
          .prepare(
            "INSERT INTO organization (id, name, slug, created_at) VALUES (?1, 'evaluation-criterion', 'evaluation-criterion-' || ?1, 0)",
          )
          .bind(organizationId),
        db
          .prepare(
            `INSERT INTO evaluation_criterion (id, organization_id, name, description, status, is_public, updated_by_user_id, created_at, updated_at)
            VALUES (?, ?, ?, '', 'ACTIVE', 1, ?, 0, 0)`,
          )
          .bind(id, organizationId, name, updatedByUserId),
        db
          .prepare(
            `INSERT INTO evaluation_criterion_version (id, evaluation_criterion_id, auto_distribution_mode, minimum_unit, status, effective_at)
            VALUES (?, ?, 'OWN_SHARE', ?, 'ACTIVE', 0)`,
          )
          .bind(`ecver_${crypto.randomUUID()}`, id, minimumUnit),
      ]);
      return id;
    },

    async insertExchangeRate(sourceId, targetId, multiplier) {
      await db
        .prepare(
          `INSERT INTO exchange_rate (source_evaluation_criterion_id, target_evaluation_criterion_id, multiplier, status, version, created_at, updated_at)
          VALUES (?, ?, ?, 'ACTIVE', 1, 0, 0)`,
        )
        .bind(sourceId, targetId, multiplier)
        .run();
    },

    async insertPointAccount(userId, evaluationCriterionId, balance) {
      await db
        .prepare(
          `INSERT INTO point_account (user_id, evaluation_criterion_id, balance, evaluation_total, version, created_at, updated_at)
          VALUES (?, ?, ?, '0', 1, 0, 0)`,
        )
        .bind(userId, evaluationCriterionId, balance)
        .run();
    },

    async insertAnnouncement(userId, title) {
      const announcementId = `ann_${crypto.randomUUID()}`;
      const content = JSON.stringify({ ja: { title, body: `${title}の本文` } });
      const target = { type: "EVALUATION_CRITERION", id: "ec_e2e", name: "E2Eの評価軸" };
      const payload = JSON.stringify({ targets: [target], detail: null });
      await db.batch([
        db
          .prepare(
            `INSERT INTO announcement (id, target_type, target_id, audience, content, sender_user_id, recipient_count, created_at)
            VALUES (?, ?, ?, 'BOTH', ?, ?, 1, ?)`,
          )
          .bind(announcementId, target.type, target.id, content, userId, Date.now()),
        db
          .prepare(
            `INSERT INTO notification (id, user_id, notification_type, announcement_id, source_id, payload, read_at, created_at)
            VALUES (?, ?, 'ANNOUNCEMENT', ?, NULL, ?, NULL, ?)`,
          )
          .bind(`ntf_${crypto.randomUUID()}`, userId, announcementId, payload, Date.now()),
      ]);
    },

    dispose: () => proxy.dispose(),
  };
}

/**
 * Workerと同じ認証設定に、Test Utilsを加えたテスト専用の認証インスタンスを作る。
 * Cookieの名前・署名の鍵・Sessionの保存先を、E2EのWorkerとそろえる。
 */
function createTestAuth(env: Env) {
  const { options } = createAuth(env);
  return betterAuth({ ...options, plugins: [...options.plugins, testUtils()] });
}
