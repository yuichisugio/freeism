import { eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type { DeclaredAccountRepository } from "../../../usecases/ports/declared-account-repository.ts";
import type { ExternalAccount } from "../../../usecases/ports/user-repository.ts";
import { user } from "../schema/auth.ts";

/**
 * D1の`user`から、本人が登録した外部サービスのアカウント名を読む。
 * `externalAccounts`の列は文字列のため、JSONとの変換をここで行う。
 */
export class D1DeclaredAccountRepository implements DeclaredAccountRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async listByUser(userId: string) {
    const rows = await this.#db
      .select({ externalAccounts: user.externalAccounts })
      .from(user)
      .where(eq(user.id, userId));
    return rows.flatMap(
      ({ externalAccounts }) => JSON.parse(externalAccounts) as ExternalAccount[],
    );
  }
}
