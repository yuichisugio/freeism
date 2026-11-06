import { type SQL, sql, type SQLWrapper } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias } from "drizzle-orm/sqlite-core";

import type { AnnouncementTarget } from "../../../domain/notifications/announcement";
import type {
  AdminRoleChange,
  AnnouncementAudience,
  PointResultDelta,
  PointResultOperation,
  TargetStatus,
} from "../../../domain/notifications/notification";
import { APP_ADMIN_ROLE } from "../../../domain/users/app-admin";
import { oauthClient, user } from "../schema/auth";
import { evaluationCriterion } from "../schema/evaluation-criterion";
import { notification } from "../schema/notification";
import { pointPackage } from "../schema/point-package";
import { manageableBy } from "./manageable-sql";
import { jsonArrayChunks } from "./d1-point-ledger-queries";

/**
 * 受信者をSQLの中で決める通知の対象。
 */
export type NotificationRecipientTarget = AnnouncementTarget;

/**
 * 状態を変える評価軸・パッケージと、変更後の名前・公開の設定。
 * 受信者ごとの名前は、変更後の設定で閲覧できるかで決める。
 */
export interface StatusChangedTarget {
  type: "EVALUATION_CRITERION" | "POINT_PACKAGE";
  id: string;
  name: string;
  isPublic: boolean;
}

/**
 * 通知のIDを行ごとに作る式。
 * 受信者をSQLの中で決めるため、`ntf_`付きのUUIDv4をSQLの乱数で作る。
 * variantの1文字は、`random()`の下位2ビットで`8`・`9`・`a`・`b`から選ぶ。
 * @see ../../../domain/ids/prefixed-id.ts
 */
export const notificationIdSql = sql`'ntf_' || lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))`;

// --------------------------------------------------

/**
 * 対象と送信範囲から、受信者の`user_id`を重複なく選ぶ`SELECT`を作る。
 * 退会済みの利用者は除き、ログイン停止中の利用者は含める。
 * 共同管理者は、アプリ全体では`appAdmin`、評価軸・パッケージ・OAuthクライアントでは対象の管理者とする。
 * 関係ユーザーは、アプリ全体では利用中の全員、評価軸ではその軸の口座を持つ人、パッケージでは現在の登録者と、直接・間接にそのパッケージを含む親パッケージの管理者、OAuthクライアントでは同意が残る人とする。
 * パッケージの登録者は時刻`at`で有効な自動分配の設定、親パッケージは各パッケージの最新のバージョンの構成で決める。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 * @see ./d1-notification-queries.worker.test.ts
 */
export function recipientsSql(
  target: NotificationRecipientTarget,
  audience: AnnouncementAudience,
  at: number,
): SQL {
  const sources = [
    ...(audience === "RELATED_USERS" ? [] : [coAdminsSql(target)]),
    ...(audience === "CO_ADMINS" ? [] : relatedUsersSql(target, at)),
  ];
  return sql`SELECT recipient.user_id FROM (${sql.join(sources, sql` UNION `)}) AS recipient
    JOIN ${user} ON ${user.id} = recipient.user_id
    WHERE ${user.pointsStatus} = 'ACTIVE'`;
}

/**
 * 1回の確定で増減を受けた本人ごとに、ポイントの結果の通知を作るか、同じ確定元の通知へ額を追記する文を返す。
 * 確定元`sourceId`は、新しい結果では冪等性の結果のID、既存の結果の訂正では訂正の契機の冪等性の結果のIDに`:CORRECTION`を付けた値とする。
 * 訂正の確定元はSQLの式でも渡せる。
 * 追記では、回の額を`detail.amountParts`の末尾へ足し、対象を重ねずに加え、日時を新しくして未読に戻す。
 * 退会済みの本人には作らない。
 * 非公開の軸の名前を口座の保有者へ見せるため、口座の書き込みより後ろに置く。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 * @see ./d1-notification-queries.worker.test.ts
 */
export function pointResultNotificationQueries(
  db: DrizzleD1Database,
  {
    sourceId,
    operation,
    at,
    deltas,
  }: {
    sourceId: string | SQL;
    operation: PointResultOperation;
    at: number;
    deltas: readonly PointResultDelta[];
  },
): BatchItem<"sqlite">[] {
  const criterion = alias(evaluationCriterion, "criterion");
  const recipientId = sql`delta.user_id`;
  const targets = sql`(SELECT json_group_array(json_object('type', 'EVALUATION_CRITERION', 'id', amount.key, 'name', ${criterionNameSql(db, recipientId, criterion)}))
    FROM json_each(delta.amounts) AS amount JOIN ${evaluationCriterion} AS ${criterion} ON ${criterion.id} = amount.key)`;
  const existing = sql`${notification.payload}`;
  // 追記する回の対象のうち、既にある対象と同じIDのものを除いて後ろへ加える。
  const mergedTargets = sql`(SELECT json_group_array(json(merged.value)) FROM (
      SELECT value FROM json_each(${existing}, '$.targets')
      UNION ALL
      SELECT added.value FROM json_each(excluded.payload, '$.targets') AS added
      WHERE added.value ->> 'id' NOT IN (SELECT value ->> 'id' FROM json_each(${existing}, '$.targets'))
    ) AS merged)`;
  return jsonArrayChunks(deltas).map((rows) =>
    db
      .insert(notification)
      .select(
        sql`SELECT ${notificationIdSql}, delta.user_id, 'POINT_RESULT', NULL, ${sourceId},
          json_object('targets', json(${targets}), 'detail', json_object('operation', ${operation}, 'amountParts', json_array(json(delta.amounts)))),
          NULL, ${at}
        FROM (SELECT value ->> 'userId' AS user_id, value -> 'amounts' AS amounts FROM json_each(${rows})) AS delta
        JOIN ${user} ON ${user.id} = delta.user_id
        WHERE ${user.pointsStatus} = 'ACTIVE'`,
      )
      .onConflictDoUpdate({
        target: [notification.userId, notification.sourceId],
        targetWhere: sql`${notification.sourceId} IS NOT NULL`,
        set: {
          payload: sql`json_set(${existing}, '$.targets', json(${mergedTargets}), '$.detail.amountParts[#]', json(excluded.payload -> '$.detail.amountParts[0]'))`,
          readAt: sql`NULL`,
          createdAt: sql`excluded.created_at`,
        },
      }),
  );
}

/**
 * 評価軸・パッケージの停止・再開・削除を、その対象の共同管理者と関係ユーザーへ通知する文を返す。
 * 対象の`version`が`expectedVersion`の場合だけ作るため、本体の更新・削除より前に置く。
 * 削除では、対象と管理者所属を消す直前の関係から受信者を決める。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 * @see ./d1-notification-queries.worker.test.ts
 */
export function targetStatusNotificationQuery(
  db: DrizzleD1Database,
  {
    target,
    status,
    expectedVersion,
    at,
  }: { target: StatusChangedTarget; status: TargetStatus; expectedVersion: number; at: number },
): BatchItem<"sqlite"> {
  const table = target.type === "EVALUATION_CRITERION" ? evaluationCriterion : pointPackage;
  const row = alias(table, "target");
  const recipientId = sql`recipient.user_id`;
  const settings = {
    id: row.id,
    organizationId: row.organizationId,
    name: sql`${target.name}`,
    isPublic: sql`${target.isPublic ? 1 : 0}`,
  };
  const name =
    target.type === "EVALUATION_CRITERION"
      ? criterionNameSql(db, recipientId, settings)
      : pointPackageNameSql(db, recipientId, settings);
  return db.insert(notification).select(
    sql`SELECT ${notificationIdSql}, recipient.user_id, 'TARGET_STATUS_CHANGE', NULL, NULL,
      json_object('targets', json_array(json_object('type', ${target.type}, 'id', ${target.id}, 'name', ${name})), 'detail', json_object('status', ${status})),
      NULL, ${at}
    FROM (${recipientsSql(target, "BOTH", at)}) AS recipient
    JOIN ${table} AS ${row} ON ${row.id} = ${target.id} AND ${row.version} = ${expectedVersion}`,
  );
}

/**
 * 管理者の追加・解除を、変更された本人へ通知する文を返す。
 * 対象の名前は、変更後の権限で本人が閲覧できるときだけ入れる。
 * アプリ全体の対象は、IDと名前を`null`とする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 * @see ./d1-notification-queries.worker.test.ts
 */
export function adminRoleChangeQuery(
  db: DrizzleD1Database,
  {
    userId,
    target,
    change,
    at,
  }: { userId: string; target: NotificationRecipientTarget; change: AdminRoleChange; at: number },
): BatchItem<"sqlite"> {
  const payloadOf = (targetJson: SQL) =>
    sql`json_object('targets', json_array(${targetJson}), 'detail', json_object('change', ${change}))`;
  if (target.type === "APP") {
    return db.insert(notification).values({
      id: sql`${notificationIdSql}`,
      userId,
      notificationType: "ADMIN_ROLE_CHANGE",
      payload: sql`${payloadOf(sql`json_object('type', 'APP', 'id', NULL, 'name', NULL)`)}`,
      createdAt: at,
    });
  }
  const { source, condition, json } = targetRowOf(db, target, sql`${userId}`);
  return db.insert(notification).select(
    sql`SELECT ${notificationIdSql}, ${userId}, 'ADMIN_ROLE_CHANGE', NULL, NULL,
      ${payloadOf(json)},
      NULL, ${at}
    FROM ${source} WHERE ${condition}`,
  );
}

/**
 * OAuthクライアントの停止・再開・削除を、その共同管理者と関係ユーザーへ通知する文を返す。
 * 削除では、クライアントとOrganizationを消す直前の関係から受信者を決めるため、削除の文より前に置く。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 * @see ../../../http/routes/oauth-client-routes.worker.test.ts
 */
export function oauthClientStatusNotificationQuery(
  db: DrizzleD1Database,
  { clientId, status, at }: { clientId: string; status: TargetStatus; at: number },
): BatchItem<"sqlite"> {
  const target = { type: "OAUTH_CLIENT", id: clientId } as const;
  const { source, condition, json } = targetRowOf(db, target, sql`recipient.user_id`);
  return db.insert(notification).select(
    sql`SELECT ${notificationIdSql}, recipient.user_id, 'TARGET_STATUS_CHANGE', NULL, NULL,
      json_object('targets', json_array(${json}), 'detail', json_object('status', ${status})),
      NULL, ${at}
    FROM (${recipientsSql(target, "BOTH", at)}) AS recipient JOIN ${source} ON ${condition}`,
  );
}

/**
 * お知らせを、対象と送信範囲から決まる受信者それぞれへ通知する文を返す。
 * 対象の名前は、受信者が送信時に閲覧できるときだけ入れ、アプリ全体の対象はIDと名前を`null`とする。
 * お知らせの行を参照するため、お知らせの保存より後ろに置く。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 * @see ../../../http/routes/announcement-routes.worker.test.ts
 */
export function announcementNotificationQuery(
  db: DrizzleD1Database,
  {
    announcementId,
    target,
    audience,
    at,
  }: {
    announcementId: string;
    target: NotificationRecipientTarget;
    audience: AnnouncementAudience;
    at: number;
  },
): BatchItem<"sqlite"> {
  const insertOf = (targetJson: SQL, join: SQL) =>
    db.insert(notification).select(
      sql`SELECT ${notificationIdSql}, recipient.user_id, 'ANNOUNCEMENT', ${announcementId}, NULL,
        json_object('targets', json_array(${targetJson}), 'detail', NULL),
        NULL, ${at}
      FROM (${recipientsSql(target, audience, at)}) AS recipient ${join}`,
    );
  if (target.type === "APP") {
    return insertOf(sql`json_object('type', 'APP', 'id', NULL, 'name', NULL)`, sql``);
  }
  const { source, condition, json } = targetRowOf(db, target, sql`recipient.user_id`);
  return insertOf(json, sql`JOIN ${source} ON ${condition}`);
}

// --------------------------------------------------

/**
 * アプリ全体を除く対象の行を読む表と条件、通知に入れる対象のJSONを作る。
 * 対象名は、受信者が閲覧できるときだけ入れる。
 * OAuthクライアントの名前は、同意画面で公開するアプリ名のため、受信者によらず入れる。
 */
function targetRowOf(
  db: DrizzleD1Database,
  target: Exclude<NotificationRecipientTarget, { type: "APP" }>,
  recipientId: SQL,
): { source: SQL; condition: SQL; json: SQL } {
  if (target.type === "OAUTH_CLIENT") {
    return {
      source: sql`${oauthClient}`,
      condition: sql`${oauthClient.clientId} = ${target.id}`,
      json: sql`json_object('type', 'OAUTH_CLIENT', 'id', ${oauthClient.clientId}, 'name', ${oauthClient.name})`,
    };
  }
  const table = target.type === "EVALUATION_CRITERION" ? evaluationCriterion : pointPackage;
  const row = alias(table, "target");
  const name =
    target.type === "EVALUATION_CRITERION"
      ? criterionNameSql(db, recipientId, row)
      : pointPackageNameSql(db, recipientId, row);
  return {
    source: sql`${table} AS ${row}`,
    condition: sql`${row.id} = ${target.id}`,
    json: sql`json_object('type', ${target.type}, 'id', ${row.id}, 'name', ${name})`,
  };
}

/**
 * 名前の公開を判定する対象の列か式。
 */
interface NamedTarget {
  id: SQLWrapper;
  organizationId: SQLWrapper;
  name: SQLWrapper;
  isPublic: SQLWrapper;
}

/**
 * 受信者が評価軸の名前を閲覧できれば名前を、できなければNULLを返す式。
 * 公開の軸か、受信者が軸の管理者か`appAdmin`か、軸の口座を持てば閲覧できる。
 */
function criterionNameSql(db: DrizzleD1Database, recipientId: SQL, criterion: NamedTarget): SQL {
  return sql`CASE WHEN ${criterion.isPublic} = 1 OR ${manageableBy(db, recipientId, criterion.organizationId)}
    OR EXISTS (SELECT 1 FROM point_account WHERE point_account.user_id = ${recipientId} AND point_account.evaluation_criterion_id = ${criterion.id})
    THEN ${criterion.name} END`;
}

/**
 * 受信者がパッケージの名前を閲覧できれば名前を、できなければNULLを返す式。
 * 公開のパッケージか、受信者がパッケージの管理者か`appAdmin`なら閲覧できる。
 * 親パッケージの管理権限だけでは、子パッケージの名前を閲覧できない。
 */
function pointPackageNameSql(
  db: DrizzleD1Database,
  recipientId: SQL,
  pointPackageRow: Omit<NamedTarget, "id">,
): SQL {
  return sql`CASE WHEN ${pointPackageRow.isPublic} = 1 OR ${manageableBy(db, recipientId, pointPackageRow.organizationId)}
    THEN ${pointPackageRow.name} END`;
}

/**
 * 対象の共同管理者の`user_id`を選ぶ`SELECT`。
 */
function coAdminsSql(target: NotificationRecipientTarget): SQL {
  switch (target.type) {
    case "APP":
      return sql`SELECT id AS user_id FROM user WHERE role = ${APP_ADMIN_ROLE}`;
    case "EVALUATION_CRITERION":
      return sql`SELECT member.user_id FROM member
        JOIN evaluation_criterion ON evaluation_criterion.organization_id = member.organization_id
        WHERE evaluation_criterion.id = ${target.id}`;
    case "POINT_PACKAGE":
      return sql`SELECT member.user_id FROM member
        JOIN point_package ON point_package.organization_id = member.organization_id
        WHERE point_package.id = ${target.id}`;
    case "OAUTH_CLIENT":
      return sql`SELECT member.user_id FROM member
        JOIN oauth_client ON oauth_client.reference_id = member.organization_id
        WHERE oauth_client.client_id = ${target.id}`;
  }
}

/**
 * 対象の関係ユーザーの`user_id`を選ぶ`SELECT`の一覧。
 */
function relatedUsersSql(target: NotificationRecipientTarget, at: number): SQL[] {
  switch (target.type) {
    case "APP":
      return [sql`SELECT id AS user_id FROM user`];
    case "EVALUATION_CRITERION":
      return [sql`SELECT user_id FROM point_account WHERE evaluation_criterion_id = ${target.id}`];
    case "POINT_PACKAGE":
      return [
        // 本人ごとに時刻`at`で有効な最新の設定が、そのパッケージを登録していれば登録者とする。
        // 自動分配の有効・無効は問わない。
        sql`SELECT setting.user_id FROM auto_distribution_target_version AS registration
          JOIN auto_distribution_setting_version AS setting ON setting.id = registration.auto_distribution_setting_version_id
          WHERE registration.point_package_id = ${target.id}
            AND setting.effective_at = (
              SELECT max(latest.effective_at) FROM auto_distribution_setting_version AS latest
              WHERE latest.user_id = setting.user_id AND latest.effective_at <= ${at}
            )`,
        // 最新のバージョンの構成で、直接・間接にそのパッケージを子に持つ親パッケージの管理者。
        sql`SELECT member.user_id FROM (
          WITH RECURSIVE ancestor(id) AS (
            SELECT ${target.id}
            UNION
            SELECT parent.point_package_id FROM ancestor
            JOIN point_package_component_version AS component ON component.child_point_package_id = ancestor.id
            JOIN point_package_version AS parent ON parent.id = component.point_package_version_id
            WHERE parent.effective_at = (
              SELECT max(latest.effective_at) FROM point_package_version AS latest
              WHERE latest.point_package_id = parent.point_package_id
            )
          )
          SELECT id FROM ancestor WHERE id <> ${target.id}
        ) AS parent_package
        JOIN point_package ON point_package.id = parent_package.id
        JOIN member ON member.organization_id = point_package.organization_id`,
      ];
    case "OAUTH_CLIENT":
      // トークンの期限切れは問わず、Points側に同意が残る人とする。
      return [sql`SELECT user_id FROM oauth_consent WHERE client_id = ${target.id}`];
  }
}
