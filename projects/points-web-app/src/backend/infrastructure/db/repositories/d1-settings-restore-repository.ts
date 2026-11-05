import { and, eq, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";

import type { IdempotencyResult } from "../../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../../domain/ids/prefixed-id";
import type {
  SettingsRestoreCatalog,
  SettingsRestoreChange,
  SettingsRestoreLookup,
  SettingsRestoreRepository,
} from "../../../usecases/ports/settings-restore-repository";
import { isForeignKeyViolation, isNotNullViolation } from "../d1-errors";
import { member } from "../schema/auth";
import { evaluationCriterion, evaluationCriterionVersion } from "../schema/evaluation-criterion";
import { pointAccount } from "../schema/point-ledger";
import {
  addAutoDistributionVersionQueries,
  reorderAutoDistributionTargetsQuery,
  selectLatestTargets,
  selectLatestVersion,
} from "./d1-auto-distribution-setting-repository";
import {
  criterionColumns,
  evaluationCriterionCreateQueries,
  evaluationCriterionUpdateQueries,
  evaluationCriterionVersionGuardQuery,
  isLatestVersion,
  toCriterion,
} from "./d1-evaluation-criterion-repository";
import {
  exchangeRateSaveQuery,
  exchangeRateVersionGuardQuery,
  selectExchangeRates,
} from "./d1-exchange-rate-repository";
import { saveIdempotencyResultQueries } from "./d1-idempotency-result-repository";
import {
  pointPackageCreateQueries,
  pointPackageUpdateQueries,
  pointPackageVersionGuardQuery,
  selectLatestPointPackages,
  toManagedPointPackages,
} from "./d1-point-package-repository";
import { profileSettingsQueries } from "./d1-user-repository";
import { manageableBy } from "./manageable-sql";

/**
 * D1を保存先とする、設定復元の読み出しと確定。
 * 各保存先の問い合わせと文の組み立てを使い回し、読み出しと確定をそれぞれ1つのbatchにする。
 * 複数のIDは、件数によらず1つのパラメーターで渡すため、JSONの配列を`json_each()`で展開する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 * @see ../../../http/routes/settings-restore-routes.worker.test.ts
 */
export class D1SettingsRestoreRepository implements SettingsRestoreRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async loadCatalog(
    actorId: string,
    {
      evaluationCriterionIds,
      pointPackageIds,
      exchangeRatePairs,
      pointAccountEvaluationCriterionIds,
    }: SettingsRestoreLookup,
  ): Promise<SettingsRestoreCatalog> {
    const { db } = this;
    const [packageRowsQuery, packageComponentsQuery] = selectLatestPointPackages(
      db,
      (pointPackageId) => isOneOfIds(pointPackageId, pointPackageIds),
      actorId,
    );
    const [
      criteria,
      packageRows,
      packageComponents,
      memberships,
      rates,
      settingVersions,
      settingTargets,
      accounts,
    ] = await db.batch([
      db
        .select({
          ...criterionColumns,
          manageable: manageableBy(db, actorId, evaluationCriterion.organizationId).as(
            "manageable",
          ),
        })
        .from(evaluationCriterion)
        .innerJoin(evaluationCriterionVersion, isLatestVersion)
        .where(isOneOfIds(evaluationCriterion.id, evaluationCriterionIds)),
      packageRowsQuery,
      packageComponentsQuery,
      db
        .select({ organizationId: member.organizationId })
        .from(member)
        .where(eq(member.userId, actorId)),
      selectExchangeRates(db, exchangeRatePairs),
      selectLatestVersion(db, actorId),
      selectLatestTargets(db, actorId),
      db
        .select({ evaluationCriterionId: pointAccount.evaluationCriterionId })
        .from(pointAccount)
        .where(
          and(
            eq(pointAccount.userId, actorId),
            isOneOfIds(pointAccount.evaluationCriterionId, pointAccountEvaluationCriterionIds),
          ),
        ),
    ]);
    const memberOrganizationIds = new Set(memberships.map(({ organizationId }) => organizationId));
    const [settingVersion] = settingVersions;
    return {
      evaluationCriteria: new Map(
        criteria.map(({ manageable, ...row }) => {
          const criterion = toCriterion(row);
          return [
            criterion.id,
            {
              ...criterion,
              manageable: manageable === 1,
              isMember: memberOrganizationIds.has(criterion.organizationId),
            },
          ];
        }),
      ),
      pointPackages: new Map(
        toManagedPointPackages(packageRows, packageComponents).map((pointPackage) => [
          pointPackage.id,
          { ...pointPackage, isMember: memberOrganizationIds.has(pointPackage.organizationId) },
        ]),
      ),
      exchangeRates: rates,
      autoDistributionSetting:
        settingVersion === undefined ? null : { ...settingVersion, targets: settingTargets },
      pointAccountEvaluationCriterionIds: new Set(
        accounts.map(({ evaluationCriterionId }) => evaluationCriterionId),
      ),
    };
  }

  async apply(
    changes: readonly SettingsRestoreChange[],
    result: IdempotencyResult,
  ): Promise<boolean> {
    const [first, ...rest] = [
      ...changes.flatMap((change) => this.changeQueries(change)),
      ...saveIdempotencyResultQueries(this.db, result),
    ];
    try {
      await this.db.batch([first!, ...rest]);
      return true;
    } catch (error) {
      // 照らした`version`の違いはNOT NULLの違反、参照先の削除は外部キーの違反で、batch全体を取り消す。
      if (
        VERSION_COLUMNS.some((column) => isNotNullViolation(error, column)) ||
        isForeignKeyViolation(error)
      ) {
        return false;
      }
      throw error;
    }
  }

  /**
   * 1件の変更を確定する文を、各保存先の組み立てで作る。
   * 更新は、`version`を照らす文を前に置く。
   */
  private changeQueries(change: SettingsRestoreChange): BatchItem<"sqlite">[] {
    const { db } = this;
    switch (change.type) {
      case "EVALUATION_CRITERION_CREATE":
        return evaluationCriterionCreateQueries(db, change.criterion);
      case "EVALUATION_CRITERION_UPDATE":
        return [
          evaluationCriterionVersionGuardQuery(db, change.update.id, change.update.expectedVersion),
          ...evaluationCriterionUpdateQueries(db, change.update),
        ];
      case "EVALUATION_CRITERION_VERIFY":
        return [evaluationCriterionVersionGuardQuery(db, change.id, change.expectedVersion)];
      case "POINT_PACKAGE_CREATE":
        return pointPackageCreateQueries(db, change.pointPackage);
      case "POINT_PACKAGE_UPDATE":
        return [
          pointPackageVersionGuardQuery(db, change.update.id, change.update.expectedVersion),
          ...pointPackageUpdateQueries(db, change.update),
        ];
      case "POINT_PACKAGE_VERIFY":
        return [pointPackageVersionGuardQuery(db, change.id, change.expectedVersion)];
      case "EXCHANGE_RATE_SAVE":
        return [exchangeRateSaveQuery(db, change.change, change.now)];
      case "EXCHANGE_RATE_VERIFY":
        return [exchangeRateVersionGuardQuery(db, change.pair, change.expectedVersion)];
      case "PROFILE":
        return [...profileSettingsQueries(db, change.userId, change.update)];
      case "AUTO_DISTRIBUTION_VERSION":
        return [
          ...addAutoDistributionVersionQueries(db, {
            id: createPrefixedId("adver"),
            userId: change.userId,
            settings: change.settings,
            effectiveAt: change.effectiveAt,
          }),
        ];
      case "AUTO_DISTRIBUTION_REORDER":
        return [reorderAutoDistributionTargetsQuery(db, change.versionId, change.pointPackageIds)];
    }
  }
}

// --------------------------------------------------

/**
 * 照らした`version`が違うときにNULLにする列。
 */
const VERSION_COLUMNS = [
  "evaluation_criterion.version",
  "point_package.version",
  "exchange_rate.version",
];

/**
 * 列の値が、指定したIDのいずれかであるという条件を作る。
 */
function isOneOfIds(column: AnySQLiteColumn, ids: readonly string[]): SQL {
  return sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
}
