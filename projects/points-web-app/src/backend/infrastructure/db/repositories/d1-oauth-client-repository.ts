import { asc, desc, eq, type SQL, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type { TargetStatus } from "../../../domain/notifications/notification";
import {
  OAUTH_CLIENT_ADMIN_ROLE,
  OAUTH_CLIENT_LIMIT_PER_USER,
  type OAuthClient,
  type OAuthClientStatus,
} from "../../../domain/oauth-clients/oauth-client";
import type {
  OAuthClientPage,
  OAuthClientRepository,
} from "../../../usecases/ports/oauth-client-repository";
import { generateStandardId } from "../../auth/auth-options";
import { member, oauthClient, organization } from "../schema/auth";
import { oauthClientStatusNotificationQuery } from "./d1-notification-queries";
import { manageableBy } from "./manageable-sql";

/**
 * OAuthクライアントのOrganizationの`name`。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
const ORGANIZATION_NAME = "oauth-client";

/**
 * 登録を始めた所属だけのOrganizationを、管理件数に数える時間（ミリ秒）。
 * Organizationを作ってから標準の登録が終わるまでの間に、同時の登録が上限を超えないよう数える。
 * 登録に失敗したOrganizationは同じ要求で削除するため、この時間を過ぎて残るのは削除の前に処理が止まった場合だけとする。
 */
const PENDING_REGISTRATION_MILLISECONDS = 60_000;

/**
 * クライアントとして読む、標準の`oauth_client`の列。
 */
const clientColumns = {
  clientId: oauthClient.clientId,
  referenceId: oauthClient.referenceId,
  name: oauthClient.name,
  uri: oauthClient.uri,
  metadata: oauthClient.metadata,
  redirectUris: oauthClient.redirectUris,
  jwks: oauthClient.jwks,
  disabled: oauthClient.disabled,
  createdAt: oauthClient.createdAt,
  updatedAt: oauthClient.updatedAt,
};

/**
 * Better Authの標準の`oauth_client`・`organization`・`member`を保存先とする、OAuthクライアントの保存先。
 * クライアントの登録と、所属する管理者の更新は、Better Authの標準のAPIで行う。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#oauthクライアント管理のapi
 * @see ../../../http/routes/oauth-client-routes.worker.test.ts
 */
export class D1OAuthClientRepository implements OAuthClientRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async countManagedClients(userId: string, now: number): Promise<number> {
    const row = await this.db.get<{ count: number }>(
      sql`SELECT (${managedClientCountSql(userId, now)}) AS count`,
    );
    return row.count;
  }

  /**
   * 件数の判定とOrganizationの作成を1つの文にし、所属の作成と同じbatchで確定する。
   * 同時の登録は、先に確定した登録の所属を数えるため、上限を超えない。
   */
  async reserveOrganization(userId: string, now: number): Promise<string | null> {
    const organizationId = generateStandardId();
    const [created] = await this.db.batch([
      this.db.insert(organization).select(
        sql`SELECT ${organizationId}, ${ORGANIZATION_NAME}, ${`${ORGANIZATION_NAME}-${organizationId}`}, NULL, ${now}, NULL
          WHERE (${managedClientCountSql(userId, now)}) < ${OAUTH_CLIENT_LIMIT_PER_USER}`,
      ),
      this.db.insert(member).select(
        sql`SELECT ${generateStandardId()}, ${organizationId}, ${userId}, ${OAUTH_CLIENT_ADMIN_ROLE}, ${now}
          WHERE EXISTS (SELECT 1 FROM ${organization} WHERE ${organization.id} = ${organizationId})`,
      ),
    ]);
    return created.meta.changes > 0 ? organizationId : null;
  }

  async releaseOrganization(organizationId: string): Promise<void> {
    await this.db.delete(organization).where(eq(organization.id, organizationId));
  }

  async attachOrganization(clientId: string, organizationId: string): Promise<void> {
    await this.db
      .update(oauthClient)
      .set({ referenceId: organizationId })
      .where(eq(oauthClient.clientId, clientId));
  }

  async find(clientId: string): Promise<OAuthClient | null> {
    const row = await this.db
      .select(clientColumns)
      .from(oauthClient)
      .where(eq(oauthClient.clientId, clientId))
      .get();
    return row === undefined ? null : toOAuthClient(row);
  }

  async list(
    viewerId: string,
    { page, pageSize }: { page: number; pageSize: number },
  ): Promise<OAuthClientPage> {
    const rows = await this.db
      .select(clientColumns)
      .from(oauthClient)
      .where(manageableBy(this.db, viewerId, oauthClient.referenceId))
      .orderBy(desc(oauthClient.createdAt), asc(oauthClient.clientId))
      .limit(pageSize + 1)
      .offset((page - 1) * pageSize);
    return { items: rows.slice(0, pageSize).map(toOAuthClient), hasNext: rows.length > pageSize };
  }

  async saveStatus(
    clientId: string,
    status: OAuthClientStatus,
    now: number,
    notify: boolean,
  ): Promise<void> {
    const update = this.db
      .update(oauthClient)
      .set({ disabled: status === "INACTIVE", updatedAt: new Date(now) })
      .where(eq(oauthClient.clientId, clientId));
    await this.db.batch([
      update,
      ...(notify
        ? [oauthClientStatusNotificationQuery(this.db, { clientId, status, at: now })]
        : []),
    ]);
  }

  async saveStatusNotification(clientId: string, status: TargetStatus, now: number): Promise<void> {
    await this.db.batch([
      oauthClientStatusNotificationQuery(this.db, { clientId, status, at: now }),
    ]);
  }

  async delete(client: OAuthClient, now: number): Promise<boolean> {
    const [, deleted] = await this.db.batch([
      oauthClientStatusNotificationQuery(this.db, {
        clientId: client.clientId,
        status: "DELETED",
        at: now,
      }),
      this.db.delete(oauthClient).where(eq(oauthClient.clientId, client.clientId)),
      this.db.delete(organization).where(eq(organization.id, client.organizationId)),
    ]);
    return deleted.meta.changes > 0;
  }
}

// --------------------------------------------------

/**
 * 本人が管理者として所属するクライアントの件数を数える式を作る。
 * クライアントと結び付いた所属と、時刻`now`の直前に作った所属だけのOrganization（登録の途中）を数える。
 */
function managedClientCountSql(userId: string, now: number): SQL<number> {
  return sql<number>`SELECT count(*) FROM ${member}
    JOIN ${organization} ON ${organization.id} = ${member.organizationId}
    LEFT JOIN ${oauthClient} ON ${oauthClient.referenceId} = ${member.organizationId}
    WHERE ${member.userId} = ${userId} AND ${member.role} = ${OAUTH_CLIENT_ADMIN_ROLE}
      AND (${oauthClient.id} IS NOT NULL OR ${organization.createdAt} > ${now - PENDING_REGISTRATION_MILLISECONDS})`;
}

/**
 * `oauth_client`の行を、クライアントにする。
 * Better AuthはD1で配列とJSONの列を`JSON.stringify`して渡し、DrizzleのJSONの列がさらにJSONの文字列にするため、Drizzleが戻した文字列をもう一度JSONとして読む。
 * Pointsのクライアントは、必ずOrganizationに結び付け、アプリ名を付けて登録する。
 */
function toOAuthClient(row: {
  clientId: string;
  referenceId: string | null;
  name: string | null;
  uri: string | null;
  metadata: unknown;
  redirectUris: unknown;
  jwks: string | null;
  disabled: boolean | null;
  createdAt: Date | null;
  updatedAt: Date | null;
}): OAuthClient {
  const metadata =
    row.metadata === null
      ? null
      : (JSON.parse(row.metadata as string) as { description?: string | null });
  return {
    clientId: row.clientId,
    organizationId: row.referenceId!,
    name: row.name!,
    uri: row.uri,
    description: metadata?.description ?? null,
    redirectUris: JSON.parse(row.redirectUris as string) as string[],
    jwks: JSON.parse(row.jwks!) as OAuthClient["jwks"],
    status: row.disabled === true ? "INACTIVE" : "ACTIVE",
    createdAt: row.createdAt!.getTime(),
    updatedAt: row.updatedAt!.getTime(),
  };
}
