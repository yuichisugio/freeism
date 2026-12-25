import { sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { providerIdOf } from "../../../domain/accounts-connections/accounts-connection";
import {
  pointResultDeltasOf,
  pointResultOperationOf,
} from "../../../domain/notifications/notification";
import type { AccountRef } from "../../../domain/points/point-account-plan";
import {
  type AccountsUserRef,
  accountsUserKeyOf,
  type DirectEvaluationCommitOutcome,
  type DirectEvaluationRepository,
  type DirectEvaluationUnitCommit,
  type DirectEvaluationUnitState,
} from "../../../usecases/ports/direct-evaluation-repository";
import { isUniqueViolation } from "../d1-errors";
import { account } from "../schema/auth";
import { pointLedgerEntry } from "../schema/point-ledger";
import {
  progressIdempotencyResultQueries,
  saveIdempotencyResultQueries,
} from "./d1-idempotency-result-repository";
import { isOriginPositionInverted, originPositionGuardQueries } from "./d1-ledger-position-queries";
import { pointResultNotificationQueries } from "./d1-notification-queries";
import {
  distributingUsersQuery,
  distributionNotStartedGuardQueries,
  finishIdempotencyResultQueries,
  isDistributionSettingChanged,
  registerRecipientFollowUpQuery,
} from "./d1-ledger-follow-up-queries";
import {
  accountStatesOf,
  hasLedgerInputRows,
  isPointAccountConflict,
  pointAccountStatesQuery,
  pointLedgerCommitQueries,
} from "./d1-point-ledger-queries";

/**
 * D1の標準Account・`point_ledger_entry`・`point_account`・自動分配の設定・冪等性の結果を読み書きする、直接評価の保存先。
 * 連携の一覧は件数によらず1つのパラメーターで渡すため、JSONの配列を`json_each()`で展開する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸ポイントの加算減算
 * @see ../../../http/routes/direct-evaluation-routes.worker.test.ts
 */
export class D1DirectEvaluationRepository implements DirectEvaluationRepository {
  constructor(private readonly db: DrizzleD1Database) {}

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

  hasInputRows(actorUserId: string, idempotencyKey: string): Promise<boolean> {
    return hasLedgerInputRows(this.db, actorUserId, idempotencyKey);
  }

  async readUnitState({
    accounts,
    recipientUserIds,
    at,
  }: {
    accounts: readonly AccountRef[];
    recipientUserIds: readonly string[];
    at: number;
  }): Promise<DirectEvaluationUnitState> {
    const [states, distributing] = await this.db.batch([
      pointAccountStatesQuery(this.db, accounts),
      distributingUsersQuery(this.db, recipientUserIds, at),
    ]);
    return {
      accounts: accountStatesOf(states),
      distributingUserIds: new Set(distributing.map(({ id }) => id)),
    };
  }

  async commitUnit(commit: DirectEvaluationUnitCommit): Promise<DirectEvaluationCommitOutcome> {
    const { committedAt, entries, accountWrites, undistributedRecipientUserIds, result } = commit;
    const [firstOrigin, ...restOrigins] = commit.originLedgerEntryIds;
    const originLedgerEntryIds =
      firstOrigin === undefined ? null : ([firstOrigin, ...restOrigins] as const);
    // 即時受領の件の受取人は、初回行の本人とする。
    const followUp =
      originLedgerEntryIds === null
        ? null
        : registerRecipientFollowUpQuery(this.db, {
            idempotencyResultId: result.id,
            originLedgerEntryIds,
            recipientUserId: pointLedgerEntry.userId,
            registeredAt: committedAt,
          });
    // 続きの行は初回行から写すため、初回行と結果の後に入れる。
    // 続きを登録しなかった結果は、最後の文で続きを終える。
    const resultQueries = [
      ...(commit.start
        ? saveIdempotencyResultQueries(this.db, result)
        : progressIdempotencyResultQueries(this.db, result)),
      ...(followUp === null
        ? []
        : [
            followUp,
            ...finishIdempotencyResultQueries(this.db, {
              idempotencyResultId: result.id,
              completedAt: committedAt,
            }),
          ]),
    ];
    // 直接評価の初回行はどれも元取引の初回行のため、最初の行の位置より後の元取引・契機がないことを先に確かめる。
    const queries = [
      ...originPositionGuardQueries(this.db, { at: committedAt, id: entries[0]!.id }),
      ...pointLedgerCommitQueries(this.db, { now: committedAt, entries, accountWrites }),
      // 複数の単位で確定する同じ要求は、同じ冪等性の結果を確定元にして同じ通知へ額を足す。
      ...pointResultNotificationQueries(this.db, {
        sourceId: result.id,
        operation: pointResultOperationOf(result.scope.operation),
        at: committedAt,
        deltas: pointResultDeltasOf(entries),
      }),
      ...distributionNotStartedGuardQueries(this.db, {
        ledgerEntryId: entries[0]!.id,
        recipientUserIds: undistributedRecipientUserIds,
        at: committedAt,
      }),
      ...resultQueries,
    ];
    const [first, ...rest] = queries;
    try {
      const results = await this.db.batch([first!, ...rest]);
      if (followUp === null) return "COMMITTED";
      const registered = results[queries.indexOf(followUp)] as readonly unknown[];
      return registered.length > 0 ? "COMMITTED" : "COMMITTED_WITHOUT_FOLLOW_UP";
    } catch (error) {
      if (isPointAccountConflict(error)) return "ACCOUNT_CONFLICT";
      if (isOriginPositionInverted(error)) return "POSITION_INVERTED";
      if (isDistributionSettingChanged(error)) return "DISTRIBUTION_SETTING_CHANGED";
      if (isUniqueViolation(error)) return "DUPLICATE_INPUT";
      throw error;
    }
  }
}
