import { and, asc, eq, exists, inArray, ne } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { providerIdOf } from "../../../domain/accounts-connections/accounts-connection";
import type {
  AccountsConnection,
  AccountsConnectionChange,
  AccountsConnectionRepository,
  NewAccountsConnection,
  StoredAccountsConnection,
} from "../../../usecases/ports/accounts-connection-repository";
import type { AccountsConnectionSecret } from "../../../usecases/ports/accounts-gateway";
import { isUniqueViolation } from "../d1-errors";
import { accountsConnection } from "../schema/accounts-connection";
import { account } from "../schema/auth";

/**
 * 一覧と応答に使う、秘密鍵を含まない列。
 */
const connectionColumns = {
  id: accountsConnection.id,
  origin: accountsConnection.origin,
  displayName: accountsConnection.displayName,
  clientId: accountsConnection.clientId,
  status: accountsConnection.status,
  signingPublicJwk: accountsConnection.signingPublicJwk,
  version: accountsConnection.version,
  createdAt: accountsConnection.createdAt,
  updatedAt: accountsConnection.updatedAt,
};

/**
 * D1の`accounts_connection`を保存先とする、接続先Accountsの保存先。
 * 取り下げでは、その接続先の標準Accountの行も同じbatchで削除する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../http/routes/accounts-connection-routes.worker.test.ts
 * @see ./d1-accounts-connection-repository.worker.test.ts
 */
export class D1AccountsConnectionRepository implements AccountsConnectionRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async find(id: string): Promise<StoredAccountsConnection | null> {
    const row = await this.db
      .select()
      .from(accountsConnection)
      .where(eq(accountsConnection.id, id))
      .get();
    return row ?? null;
  }

  async findOpenByOrigin(origin: string): Promise<AccountsConnection | null> {
    const row = await this.db
      .select(connectionColumns)
      .from(accountsConnection)
      .where(and(eq(accountsConnection.origin, origin), ne(accountsConnection.status, "WITHDRAWN")))
      .get();
    return row ?? null;
  }

  async findActiveSecret(id: string): Promise<AccountsConnectionSecret | null> {
    const row = await this.db
      .select()
      .from(accountsConnection)
      .where(and(eq(accountsConnection.id, id), eq(accountsConnection.status, "ACTIVE")))
      .get();
    return row === undefined ? null : secretOf(row);
  }

  async listActiveSecrets(): Promise<AccountsConnectionSecret[]> {
    const rows = await this.db
      .select()
      .from(accountsConnection)
      .where(eq(accountsConnection.status, "ACTIVE"))
      .orderBy(asc(accountsConnection.createdAt), asc(accountsConnection.id));
    return rows.map(secretOf);
  }

  listPage({
    statuses,
    offset,
    limit,
  }: Parameters<AccountsConnectionRepository["listPage"]>[0]): Promise<AccountsConnection[]> {
    return this.db
      .select(connectionColumns)
      .from(accountsConnection)
      .where(inArray(accountsConnection.status, [...statuses]))
      .orderBy(
        asc(accountsConnection.displayName),
        asc(accountsConnection.createdAt),
        asc(accountsConnection.id),
      )
      .limit(limit)
      .offset(offset);
  }

  async create(connection: NewAccountsConnection): Promise<"CREATED" | "ORIGIN_DUPLICATED"> {
    try {
      await this.db.insert(accountsConnection).values(connection);
      return "CREATED";
    } catch (error) {
      // 取り下げていない接続先のoriginの部分一意索引が、同時の作成も含めて重複を防ぐ。
      if (isUniqueViolation(error)) return "ORIGIN_DUPLICATED";
      throw error;
    }
  }

  async activate({
    id,
    expectedVersion,
    clientId,
    now,
  }: AccountsConnectionChange & { clientId: string }): Promise<boolean> {
    const result = await this.db
      .update(accountsConnection)
      .set({ status: "ACTIVE", clientId, version: expectedVersion + 1, updatedAt: now })
      .where(
        and(
          eq(accountsConnection.id, id),
          eq(accountsConnection.status, "PENDING_CLIENT_REGISTRATION"),
          eq(accountsConnection.version, expectedVersion),
        ),
      );
    return result.meta.changes > 0;
  }

  /**
   * 状態の更新と、ユーザー連携の削除を1つのbatchで確定する。
   * 削除は、この要求の更新で取り下げた後の`version`の行があるときだけ行う。
   */
  async withdraw({ id, expectedVersion, now }: AccountsConnectionChange): Promise<number | null> {
    const nextVersion = expectedVersion + 1;
    const [updated, deleted] = await this.db.batch([
      this.db
        .update(accountsConnection)
        .set({
          status: "WITHDRAWN",
          signingPrivateKeyCiphertext: null,
          dpopPrivateKeyCiphertext: null,
          version: nextVersion,
          updatedAt: now,
        })
        .where(
          and(
            eq(accountsConnection.id, id),
            ne(accountsConnection.status, "WITHDRAWN"),
            eq(accountsConnection.version, expectedVersion),
          ),
        ),
      this.db.delete(account).where(
        and(
          eq(account.providerId, providerIdOf(id)),
          exists(
            this.db
              .select({ id: accountsConnection.id })
              .from(accountsConnection)
              .where(
                and(
                  eq(accountsConnection.id, id),
                  eq(accountsConnection.status, "WITHDRAWN"),
                  eq(accountsConnection.version, nextVersion),
                ),
              ),
          ),
        ),
      ),
    ]);
    return updated.meta.changes > 0 ? deleted.meta.changes : null;
  }
}

// --------------------------------------------------

/**
 * 利用可能な接続先の行から、要求に使う鍵を取り出す。
 * `ACTIVE`の行は、CHECK制約によりClient IDと秘密鍵の暗号文を必ず持つ。
 */
function secretOf(row: StoredAccountsConnection): AccountsConnectionSecret {
  return {
    id: row.id,
    origin: row.origin,
    clientId: row.clientId!,
    signingPublicJwk: row.signingPublicJwk,
    signingPrivateKeyCiphertext: row.signingPrivateKeyCiphertext!,
    dpopPublicJwk: row.dpopPublicJwk,
    dpopPrivateKeyCiphertext: row.dpopPrivateKeyCiphertext!,
  };
}
