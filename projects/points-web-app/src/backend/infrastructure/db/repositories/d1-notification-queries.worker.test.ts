import { env } from "cloudflare:workers";
import type { BatchItem } from "drizzle-orm/batch";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vite-plus/test";

import type { AnnouncementAudience } from "../../../domain/notifications/notification";
import { insertAutoDistributionSetting } from "../../../test/support/auto-distribution";
import {
  insertAdminMember,
  insertEvaluationCriterion,
} from "../../../test/support/evaluation-criteria";
import { notificationsOf } from "../../../test/support/notifications";
import { insertPointAccount } from "../../../test/support/point-ledger";
import { insertPackageAdminMember, insertPointPackage } from "../../../test/support/point-packages";
import { insertUser } from "../../../test/support/user-rows";
import {
  adminRoleChangeQuery,
  type NotificationRecipientTarget,
  pointResultNotificationQueries,
  recipientsSql,
  targetStatusNotificationQuery,
} from "./d1-notification-queries";

const db = drizzle(env.DB);
const NOW = Date.UTC(2026, 10, 5, 12);

/**
 * 文を1回のbatchで実行する。
 */
async function run(queries: BatchItem<"sqlite">[]): Promise<void> {
  const [first, ...rest] = queries;
  await db.batch([first!, ...rest]);
}

/**
 * 受信者の`user_id`を、IDの順にD1から読む。
 */
async function recipientsOf(
  target: NotificationRecipientTarget,
  audience: AnnouncementAudience = "BOTH",
): Promise<string[]> {
  const rows = await db.all<{ user_id: string }>(recipientsSql(target, audience, NOW));
  return rows.map((row) => row.user_id).sort();
}

/**
 * 本人の通知の行を、そのままD1から読む。
 */
function rowsOf(userId: string) {
  return env.DB.prepare(
    "SELECT id, notification_type, source_id, read_at, created_at FROM notification WHERE user_id = ? ORDER BY created_at, id",
  )
    .bind(userId)
    .all<Record<string, unknown>>()
    .then(({ results }) => results);
}

/**
 * 子パッケージを割合1で入れる構成要素を作る。
 */
function packageOf(id: string) {
  return { type: "PACKAGE" as const, id, weight: 1 };
}

// --------------------------------------------------

/**
 * ポイントの結果の通知を、確定元ごと・本人ごとに1件へまとめて保存することを確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 */
describe("ポイントの結果の通知", () => {
  it("初回は作成し、同じ確定元の続きの回は額を追記し、対象を重ねずに加え、日時を新しくして未読に戻す", async () => {
    const userId = await insertUser();
    const a = await insertEvaluationCriterion({ name: "軸A", updatedByUserId: userId });
    const b = await insertEvaluationCriterion({ name: "軸B", updatedByUserId: userId });
    const sourceId = `idem_${crypto.randomUUID()}`;

    await run(
      pointResultNotificationQueries(db, {
        sourceId,
        operation: "TRANSFER",
        at: NOW,
        deltas: [{ userId, amounts: { [a]: "3" } }],
      }),
    );
    await env.DB.prepare("UPDATE notification SET read_at = ? WHERE user_id = ?")
      .bind(NOW + 1, userId)
      .run();
    await run(
      pointResultNotificationQueries(db, {
        sourceId,
        operation: "TRANSFER",
        at: NOW + 10,
        deltas: [{ userId, amounts: { [a]: "-1", [b]: "999999999999999999999999999999.9999" } }],
      }),
    );

    const [row] = await rowsOf(userId);
    expect(await rowsOf(userId)).toHaveLength(1);
    expect(row).toMatchObject({
      notification_type: "POINT_RESULT",
      source_id: sourceId,
      read_at: null,
      created_at: NOW + 10,
    });
    expect(await notificationsOf(userId)).toEqual([
      expect.objectContaining({
        targets: [
          { type: "EVALUATION_CRITERION", id: a, name: "軸A" },
          { type: "EVALUATION_CRITERION", id: b, name: "軸B" },
        ],
        detail: {
          operation: "TRANSFER",
          amounts: { [a]: "2", [b]: "999999999999999999999999999999.9999" },
        },
      }),
    ]);
  });

  it("確定元が違えば、別の通知にする", async () => {
    const userId = await insertUser();
    const a = await insertEvaluationCriterion({ updatedByUserId: userId });

    for (const sourceId of [`idem_${crypto.randomUUID()}`, `ctrg_${crypto.randomUUID()}`]) {
      await run(
        pointResultNotificationQueries(db, {
          sourceId,
          operation: "CORRECTION",
          at: NOW,
          deltas: [{ userId, amounts: { [a]: "1" } }],
        }),
      );
    }

    expect(await rowsOf(userId)).toHaveLength(2);
  });

  it("退会済みの本人には作らず、ログイン停止中の本人には保存する", async () => {
    const closed = await insertUser({ pointsStatus: "CLOSED" });
    const banned = await insertUser({ banned: true });
    const a = await insertEvaluationCriterion({ updatedByUserId: banned });

    await run(
      pointResultNotificationQueries(db, {
        sourceId: `idem_${crypto.randomUUID()}`,
        operation: "DIRECT_EVALUATION",
        at: NOW,
        deltas: [
          { userId: closed, amounts: { [a]: "1" } },
          { userId: banned, amounts: { [a]: "1" } },
        ],
      }),
    );

    expect(await rowsOf(closed)).toEqual([]);
    expect(await rowsOf(banned)).toHaveLength(1);
  });

  it("非公開の軸の名前は、口座の保有者に入れ、口座のない本人には入れない", async () => {
    const holder = await insertUser();
    const other = await insertUser();
    const owner = await insertUser();
    const hidden = await insertEvaluationCriterion({
      name: "非公開の軸",
      isPublic: false,
      updatedByUserId: owner,
    });
    await insertPointAccount({ userId: holder, evaluationCriterionId: hidden });

    await run(
      pointResultNotificationQueries(db, {
        sourceId: `idem_${crypto.randomUUID()}`,
        operation: "EXCHANGE",
        at: NOW,
        deltas: [
          { userId: holder, amounts: { [hidden]: "1" } },
          { userId: other, amounts: { [hidden]: "1" } },
        ],
      }),
    );

    expect((await notificationsOf(holder))[0]!.targets).toEqual([
      { type: "EVALUATION_CRITERION", id: hidden, name: "非公開の軸" },
    ]);
    expect((await notificationsOf(other))[0]!.targets).toEqual([
      { type: "EVALUATION_CRITERION", id: hidden, name: null },
    ]);
  });

  it("通知のIDを、行ごとに`ntf_`付きのUUIDv4で作る", async () => {
    const userIds = [await insertUser(), await insertUser(), await insertUser()];
    const a = await insertEvaluationCriterion({ updatedByUserId: userIds[0]! });

    await run(
      pointResultNotificationQueries(db, {
        sourceId: `idem_${crypto.randomUUID()}`,
        operation: "TRANSFER",
        at: NOW,
        deltas: userIds.map((userId) => ({ userId, amounts: { [a]: "1" } })),
      }),
    );

    const ids = (await Promise.all(userIds.map(rowsOf))).flat().map(({ id }) => id as string);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) {
      expect(id).toMatch(
        /^ntf_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    }
  });
});

// --------------------------------------------------

/**
 * 対象と送信範囲から、受信者を重複なく決めることを確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 */
describe("受信者", () => {
  it("評価軸は、管理者と口座を持つ人を重複なく選び、退会済みを除いてログイン停止中を含める", async () => {
    const admin = await insertUser();
    const holder = await insertUser({ banned: true });
    const closedHolder = await insertUser({ pointsStatus: "CLOSED" });
    await insertUser();
    const criterionId = await insertEvaluationCriterion({ updatedByUserId: admin });
    await insertAdminMember(criterionId, admin);
    for (const userId of [admin, holder, closedHolder]) {
      await insertPointAccount({ userId, evaluationCriterionId: criterionId, balance: "-1" });
    }
    const target = { type: "EVALUATION_CRITERION" as const, id: criterionId };

    expect(await recipientsOf(target)).toEqual([admin, holder].sort());
    expect(await recipientsOf(target, "CO_ADMINS")).toEqual([admin]);
    expect(await recipientsOf(target, "RELATED_USERS")).toEqual([admin, holder].sort());
  });

  it("パッケージは、管理者・現在の登録者・直接と間接の親パッケージの管理者を選ぶ", async () => {
    const owner = await insertUser();
    const [
      admin,
      registrant,
      disabledRegistrant,
      formerRegistrant,
      parentAdmin,
      grandParentAdmin,
      oldParentAdmin,
    ] = await Promise.all(Array.from({ length: 7 }, () => insertUser()));
    const criterionId = await insertEvaluationCriterion({ updatedByUserId: owner });
    const child = await insertPointPackage(owner, [
      { effectiveAt: 0, components: [{ type: "AXIS", id: criterionId, weight: 1 }] },
    ]);
    const parent = await insertPointPackage(owner, [
      { effectiveAt: 0, components: [packageOf(child)] },
    ]);
    const grandParent = await insertPointPackage(owner, [
      { effectiveAt: 0, components: [packageOf(parent)] },
    ]);
    // 最新のバージョンで子を外した親は、受信者を決めるのに使わない。
    const oldParent = await insertPointPackage(owner, [
      { effectiveAt: 0, components: [packageOf(child)] },
      { effectiveAt: 1, components: [{ type: "AXIS", id: criterionId, weight: 1 }] },
    ]);
    await insertPackageAdminMember(child, admin!);
    await insertPackageAdminMember(parent, parentAdmin!);
    await insertPackageAdminMember(grandParent, grandParentAdmin!);
    await insertPackageAdminMember(oldParent, oldParentAdmin!);
    await insertAutoDistributionSetting({
      userId: registrant!,
      distributionValue: "10",
      targets: [{ pointPackageId: child, weight: 1 }],
      effectiveAt: 0,
    });
    // 自動分配を無効にしたまま登録している人も、現在の登録者に含める。
    await insertAutoDistributionSetting({
      userId: disabledRegistrant!,
      enabled: false,
      distributionValue: "10",
      targets: [{ pointPackageId: child, weight: 1 }],
      effectiveAt: 0,
    });
    // 後のバージョンで登録をやめた人は、現在の登録者に含めない。
    await insertAutoDistributionSetting({
      userId: formerRegistrant!,
      distributionValue: "10",
      targets: [{ pointPackageId: child, weight: 1 }],
      effectiveAt: 0,
    });
    await insertAutoDistributionSetting({
      userId: formerRegistrant!,
      enabled: false,
      distributionValue: "10",
      targets: [],
      effectiveAt: 1,
    });
    const target = { type: "POINT_PACKAGE" as const, id: child };

    expect(await recipientsOf(target)).toEqual(
      [admin!, registrant!, disabledRegistrant!, parentAdmin!, grandParentAdmin!].sort(),
    );
    expect(await recipientsOf(target, "CO_ADMINS")).toEqual([admin]);
    expect(await recipientsOf(target, "RELATED_USERS")).toEqual(
      [registrant!, disabledRegistrant!, parentAdmin!, grandParentAdmin!].sort(),
    );
  });
});

// --------------------------------------------------

/**
 * 評価軸・パッケージの状態の変更を、受信者ごとに閲覧できる名前で保存することを確かめる。
 */
describe("状態の変更の通知", () => {
  it("非公開の子パッケージの名前を、親パッケージの管理者には入れない", async () => {
    const owner = await insertUser();
    const [childAdmin, parentAdmin] = [await insertUser(), await insertUser()];
    const criterionId = await insertEvaluationCriterion({ updatedByUserId: owner });
    const child = await insertPointPackage(owner, [
      { effectiveAt: 0, components: [{ type: "AXIS", id: criterionId, weight: 1 }] },
    ]);
    const parent = await insertPointPackage(owner, [
      { effectiveAt: 0, components: [packageOf(child)] },
    ]);
    await insertPackageAdminMember(child, childAdmin);
    await insertPackageAdminMember(parent, parentAdmin);

    await run([
      targetStatusNotificationQuery(db, {
        target: { type: "POINT_PACKAGE", id: child, name: "非公開の子", isPublic: false },
        status: "INACTIVE",
        expectedVersion: 1,
        at: NOW,
      }),
    ]);

    const expected = (name: string | null) => [
      expect.objectContaining({
        notificationType: "TARGET_STATUS_CHANGE",
        targets: [{ type: "POINT_PACKAGE", id: child, name }],
        detail: { status: "INACTIVE" },
        readAt: null,
        createdAt: NOW,
      }),
    ];
    expect(await notificationsOf(childAdmin)).toEqual(expected("非公開の子"));
    expect(await notificationsOf(parentAdmin)).toEqual(expected(null));
  });

  it("対象の`version`が違えば、作らない", async () => {
    const admin = await insertUser();
    const criterionId = await insertEvaluationCriterion({ updatedByUserId: admin });
    await insertAdminMember(criterionId, admin);

    await run([
      targetStatusNotificationQuery(db, {
        target: { type: "EVALUATION_CRITERION", id: criterionId, name: "軸", isPublic: true },
        status: "DELETED",
        expectedVersion: 2,
        at: NOW,
      }),
    ]);

    expect(await notificationsOf(admin)).toEqual([]);
  });
});

/**
 * 管理者の変更を、変更後の権限で閲覧できる名前で本人へ保存することを確かめる。
 */
describe("管理者の変更の通知", () => {
  it("非公開の評価軸の追加では名前を入れ、解除では入れず、アプリ全体の対象はIDと名前をnullにする", async () => {
    const owner = await insertUser();
    const added = await insertUser();
    const removed = await insertUser();
    const criterionId = await insertEvaluationCriterion({
      name: "非公開の軸",
      isPublic: false,
      updatedByUserId: owner,
    });
    await insertAdminMember(criterionId, added);
    const target = { type: "EVALUATION_CRITERION" as const, id: criterionId };

    await run([
      adminRoleChangeQuery(db, { userId: added, target, change: "ADDED", at: NOW }),
      adminRoleChangeQuery(db, { userId: removed, target, change: "REMOVED", at: NOW }),
      adminRoleChangeQuery(db, {
        userId: removed,
        target: { type: "APP" },
        change: "ADDED",
        at: NOW,
      }),
    ]);

    expect(await notificationsOf(added)).toEqual([
      expect.objectContaining({
        notificationType: "ADMIN_ROLE_CHANGE",
        targets: [{ type: "EVALUATION_CRITERION", id: criterionId, name: "非公開の軸" }],
        detail: { change: "ADDED" },
      }),
    ]);
    expect(
      (await notificationsOf(removed)).map(({ targets, detail }) => ({ targets, detail })),
    ).toEqual(
      expect.arrayContaining([
        {
          targets: [{ type: "EVALUATION_CRITERION", id: criterionId, name: null }],
          detail: { change: "REMOVED" },
        },
        { targets: [{ type: "APP", id: null, name: null }], detail: { change: "ADDED" } },
      ]),
    );
  });
});
