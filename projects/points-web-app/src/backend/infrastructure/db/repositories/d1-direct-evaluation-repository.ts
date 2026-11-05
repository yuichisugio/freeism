import { and, desc, eq, lte, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias } from "drizzle-orm/sqlite-core";

import { providerIdOf } from "../../../domain/accounts-connections/accounts-connection";
import type { MonthlyEvaluationMode } from "../../../domain/monthly-evaluation-settings/monthly-evaluation-setting";
import type {
  AccountKey,
  AccountRef,
  AccountState,
} from "../../../domain/points/point-account-plan";
import {
  type AccountsUserRef,
  accountsUserKeyOf,
  type DirectEvaluationCommitOutcome,
  type DirectEvaluationRepository,
  type DirectEvaluationUnitCommit,
} from "../../../usecases/ports/direct-evaluation-repository";
import { isUniqueViolation } from "../d1-errors";
import { account } from "../schema/auth";
import { monthlyEvaluationSettingVersion } from "../schema/monthly-evaluation-setting";
import { pointLedgerEntry } from "../schema/point-ledger";
import {
  progressIdempotencyResultQueries,
  saveIdempotencyResultQueries,
} from "./d1-idempotency-result-repository";
import { isOriginPositionInverted, originPositionGuardQueries } from "./d1-ledger-position-queries";
import {
  registerLedgerFollowUpQueries,
  startLedgerFollowUpQueries,
} from "./d1-ledger-follow-up-queries";
import {
  findPointAccountStates,
  isPointAccountConflict,
  pointLedgerCommitQueries,
} from "./d1-point-ledger-queries";

/**
 * D1の月別設定のバージョン・標準Account・`point_ledger_entry`・`point_account`・冪等性の結果を読み書きする、直接評価の保存先。
 * 月・連携の一覧は件数によらず1つのパラメーターで渡すため、JSONの配列を`json_each()`で展開する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸ポイントの加算減算
 * @see ../../../http/routes/direct-evaluation-routes.worker.test.ts
 */
export class D1DirectEvaluationRepository implements DirectEvaluationRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async findMonthlyEvaluationModes(
    evaluationCriterionId: string,
    evaluationMonths: readonly string[],
    at: number,
  ): Promise<Map<string, MonthlyEvaluationMode>> {
    // 月ごとに、索引`(target_evaluation_criterion_id, evaluation_month, effective_at)`で`at`以下の最新の1件だけを探す。
    const effective = alias(monthlyEvaluationSettingVersion, "effective");
    const effectiveMode = this.db
      .select({ evaluationMode: effective.evaluationMode })
      .from(effective)
      .where(
        and(
          eq(effective.targetEvaluationCriterionId, evaluationCriterionId),
          eq(effective.evaluationMonth, sql`months.value`),
          lte(effective.effectiveAt, at),
        ),
      )
      .orderBy(desc(effective.effectiveAt))
      .limit(1);
    const rows = await this.db
      .select({
        evaluationMonth: sql<string>`months.value`,
        evaluationMode: sql<MonthlyEvaluationMode | null>`(${effectiveMode})`,
      })
      .from(sql`json_each(${JSON.stringify(evaluationMonths)}) AS months`);
    return new Map(
      rows.map(({ evaluationMonth, evaluationMode }) => [
        evaluationMonth,
        evaluationMode ?? "DIRECT",
      ]),
    );
  }

  async findLinkedUserIds(users: readonly AccountsUserRef[]): Promise<Map<string, string>> {
    if (users.length === 0) return new Map();
    const connectionIdOf = new Map(
      users.map(({ connectionId }) => [providerIdOf(connectionId), connectionId]),
    );
    const pairs = JSON.stringify(
      users.map(({ connectionId, accountsUserId }) => [providerIdOf(connectionId), accountsUserId]),
    );
    // 一意索引`(provider_id, account_id)`で、組ごとに1行を引く。
    const rows = await this.db
      .select({
        providerId: account.providerId,
        accountId: account.accountId,
        userId: account.userId,
      })
      .from(account)
      .where(
        sql`(${account.providerId}, ${account.accountId}) IN (SELECT value ->> 0, value ->> 1 FROM json_each(${pairs}))`,
      );
    return new Map(
      rows.map(({ providerId, accountId, userId }) => [
        accountsUserKeyOf({
          connectionId: connectionIdOf.get(providerId)!,
          accountsUserId: accountId,
        }),
        userId,
      ]),
    );
  }

  async hasInputRows(actorUserId: string, idempotencyKey: string): Promise<boolean> {
    // 部分一意索引`(actor_user_id, idempotency_key, input_row_number)`で引く。
    const row = await this.db
      .select({ id: pointLedgerEntry.id })
      .from(pointLedgerEntry)
      .where(
        and(
          eq(pointLedgerEntry.actorUserId, actorUserId),
          eq(pointLedgerEntry.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1)
      .get();
    return row !== undefined;
  }

  findAccountStates(refs: readonly AccountRef[]): Promise<Map<AccountKey, AccountState>> {
    return findPointAccountStates(this.db, refs);
  }

  async commitUnit(commit: DirectEvaluationUnitCommit): Promise<DirectEvaluationCommitOutcome> {
    const { committedAt, entries, accountWrites, result } = commit;
    const [firstOrigin, ...restOrigins] = commit.originLedgerEntryIds;
    const originLedgerEntryIds =
      firstOrigin === undefined ? null : ([firstOrigin, ...restOrigins] as const);
    // 続きの行は初回行から写すため、初回行の後に入れる。
    const resultQueries = commit.start
      ? originLedgerEntryIds === null
        ? saveIdempotencyResultQueries(this.db, result)
        : startLedgerFollowUpQueries(this.db, { result, originLedgerEntryIds })
      : [
          ...(originLedgerEntryIds === null
            ? []
            : registerLedgerFollowUpQueries(this.db, {
                idempotencyResultId: result.id,
                originLedgerEntryIds,
                registeredAt: committedAt,
              })),
          ...progressIdempotencyResultQueries(this.db, result),
        ];
    // 直接評価の初回行はどれも元取引の初回行のため、最初の行の位置より後の元取引・契機がないことを先に確かめる。
    const [first, ...rest] = [
      ...originPositionGuardQueries(this.db, { at: committedAt, id: entries[0]!.id }),
      ...pointLedgerCommitQueries(this.db, { now: committedAt, entries, accountWrites }),
      ...resultQueries,
    ];
    try {
      await this.db.batch([first!, ...rest]);
      return "COMMITTED";
    } catch (error) {
      if (isPointAccountConflict(error)) return "ACCOUNT_CONFLICT";
      if (isOriginPositionInverted(error)) return "POSITION_INVERTED";
      if (isUniqueViolation(error)) return "DUPLICATE_INPUT";
      throw error;
    }
  }
}
