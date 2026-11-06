import { and, asc, desc, eq, inArray, notLike, or, type SQLWrapper } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias } from "drizzle-orm/sqlite-core";

import { ACCOUNTS_PROVIDER_ID_PREFIX } from "../../../domain/accounts-connections/accounts-connection";
import { APP_ADMIN_ROLE } from "../../../domain/users/app-admin";
import type {
  DataExportRepository,
  DataExportSnapshot,
} from "../../../usecases/ports/data-export-repository";
import { parseBetterAuthJson } from "../columns/better-auth-json";
import { account, member, oauthClient, oauthConsent, user } from "../schema/auth";
import { evaluationCriterion, evaluationCriterionVersion } from "../schema/evaluation-criterion";
import { exchangeRate } from "../schema/exchange-rate";
import { monthlyEvaluationSetting } from "../schema/monthly-evaluation-setting";
import { notification } from "../schema/notification";
import { pointPackage } from "../schema/point-package";
import { pointAccount } from "../schema/point-ledger";
import {
  selectLatestTargets,
  selectLatestVersion,
} from "./d1-auto-distribution-setting-repository";
import {
  criterionColumns,
  isLatestVersion,
  toCriterion,
} from "./d1-evaluation-criterion-repository";
import {
  selectMonthlySettings,
  toMonthlySettingListRow,
} from "./d1-monthly-evaluation-setting-repository";
import { selectReceivedNotifications, toReceivedNotification } from "./d1-notification-repository";
import { clientColumns, toOAuthClient } from "./d1-oauth-client-repository";
import { selectPointAccounts, toPointAccountSummary } from "./d1-point-account-repository";
import { selectLatestPointPackages, toManagedPointPackages } from "./d1-point-package-repository";
import {
  describeAccountsLink,
  describePointItem,
  selectAccountsLinks,
} from "./d1-profile-section-repository";
import { adminMembershipQueries, pointsUserColumns } from "./d1-user-repository";
import { manageableBy } from "./manageable-sql";

/**
 * D1から、JSONエクスポートの本人の設定と参照データを読む。
 * 各保存先の問い合わせの組み立てを使い回し、1つのbatchで読む。
 * 本人が管理者として登録されている対象は、Organizationの`member`で選び、`appAdmin`のロールでは広げない。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 * @see ../../../http/routes/data-export-routes.worker.test.ts
 */
export class D1DataExportRepository implements DataExportRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async loadSnapshot(userId: string): Promise<DataExportSnapshot> {
    const { db } = this;
    const managedOrganizationIds = db
      .select({ id: member.organizationId })
      .from(member)
      .where(eq(member.userId, userId));
    const managedCriterionIds = db
      .select({ id: evaluationCriterion.id })
      .from(evaluationCriterion)
      .where(inArray(evaluationCriterion.organizationId, managedOrganizationIds));
    const managedPackageIds = db
      .select({ id: pointPackage.id })
      .from(pointPackage)
      .where(inArray(pointPackage.organizationId, managedOrganizationIds));
    const [packageRowsQuery, packageComponentsQuery] = selectLatestPointPackages(
      db,
      (pointPackageId) => inArray(pointPackageId, managedPackageIds),
      userId,
    );
    const [criterionMembershipsQuery, packageMembershipsQuery, clientMembershipsQuery] =
      adminMembershipQueries(db, userId);
    const [
      users,
      accounts,
      settingVersions,
      settingTargets,
      criteria,
      packageRows,
      packageComponents,
      rates,
      monthlySettings,
      criterionMemberships,
      packageMemberships,
      clientMemberships,
      loginAccounts,
      accountsLinks,
      notifications,
      clients,
      consents,
    ] = await db.batch([
      db
        .select({ ...pointsUserColumns, createdAt: user.createdAt, role: user.role })
        .from(user)
        .where(eq(user.id, userId)),
      selectPointAccounts(db, eq(pointAccount.userId, userId)),
      selectLatestVersion(db, userId),
      selectLatestTargets(db, userId),
      db
        .select(criterionColumns)
        .from(evaluationCriterion)
        .innerJoin(evaluationCriterionVersion, isLatestVersion)
        .where(inArray(evaluationCriterion.id, managedCriterionIds))
        .orderBy(asc(evaluationCriterion.id)),
      packageRowsQuery,
      packageComponentsQuery,
      this.exchangeRatesQuery(userId, managedCriterionIds),
      selectMonthlySettings(
        db,
        inArray(monthlyEvaluationSetting.targetEvaluationCriterionId, managedCriterionIds),
      ).orderBy(
        asc(monthlyEvaluationSetting.targetEvaluationCriterionId),
        desc(monthlyEvaluationSetting.evaluationMonth),
      ),
      criterionMembershipsQuery,
      packageMembershipsQuery,
      clientMembershipsQuery,
      // トークン・パスワードの列は読まない。
      db
        .select({
          id: account.id,
          providerId: account.providerId,
          accountId: account.accountId,
          scope: account.scope,
          createdAt: account.createdAt,
          updatedAt: account.updatedAt,
        })
        .from(account)
        .where(
          and(
            eq(account.userId, userId),
            notLike(account.providerId, `${ACCOUNTS_PROVIDER_ID_PREFIX}%`),
          ),
        )
        .orderBy(asc(account.createdAt), asc(account.id)),
      selectAccountsLinks(db, userId, true),
      selectReceivedNotifications(db)
        .where(eq(notification.userId, userId))
        .orderBy(desc(notification.createdAt), desc(notification.id)),
      // 秘密の値の列は読まない。
      db
        .select(clientColumns)
        .from(oauthClient)
        .where(inArray(oauthClient.referenceId, managedOrganizationIds))
        .orderBy(asc(oauthClient.clientId)),
      db
        .select()
        .from(oauthConsent)
        .where(eq(oauthConsent.userId, userId))
        .orderBy(asc(oauthConsent.createdAt), asc(oauthConsent.id)),
    ]);
    // 認証した本人だけを指定するため、必ず本人の行がある。
    const { createdAt, role, ...pointsUser } = users[0]!;
    const [settingVersion] = settingVersions;
    return {
      user: {
        ...pointsUser,
        createdAt: createdAt.getTime(),
        isAppAdmin: role === APP_ADMIN_ROLE,
      },
      // 本人の口座は、本人に返すポイント一覧の項目で返すため、必ず1件になる。
      pointAccounts: accounts.map((row) => describePointItem(toPointAccountSummary(row), true)!),
      autoDistributionSetting:
        settingVersion === undefined ? null : { ...settingVersion, targets: settingTargets },
      evaluationCriteria: criteria.map(toCriterion),
      pointPackages: toManagedPointPackages(packageRows, packageComponents),
      exchangeRates: rates,
      monthlyEvaluationSettings: monthlySettings.map(toMonthlySettingListRow),
      adminMemberships: [...criterionMemberships, ...packageMemberships, ...clientMemberships],
      loginAccounts: loginAccounts.map(({ scope, createdAt, updatedAt, ...loginAccount }) => ({
        ...loginAccount,
        // Better Authの`listUserAccounts`と同じく、保存したscopeをカンマで分ける。
        scopes: (scope ?? "")
          .split(",")
          .map((item) => item.trim())
          .filter((item) => item !== ""),
        createdAt: createdAt.getTime(),
        updatedAt: updatedAt.getTime(),
      })),
      accountsLinks: accountsLinks.map((row) => describeAccountsLink(row, true)),
      notifications: notifications.map(toReceivedNotification),
      oauthClients: clients.map(toOAuthClient),
      oauthAuthorizations: consents.map(
        ({ resources, requestedUserInfoClaims, scopes, createdAt, updatedAt, ...consent }) => ({
          ...consent,
          resources: parseBetterAuthJson<string[]>(resources),
          requestedUserInfoClaims: parseBetterAuthJson<string[]>(requestedUserInfoClaims),
          scopes: parseBetterAuthJson<string[]>(scopes)!,
          createdAt: createdAt.getTime(),
          updatedAt: updatedAt.getTime(),
        }),
      ),
    };
  }

  /**
   * 交換先を本人が管理し、交換元を本人が閲覧できる方向の交換倍率を、交換元・交換先のIDの順に読む問い合わせを作る。
   * 交換元は、公開か本人が管理できる（`appAdmin`を含む）評価軸とする。
   */
  private exchangeRatesQuery(userId: string, managedCriterionIds: SQLWrapper) {
    const source = alias(evaluationCriterion, "source");
    return this.db
      .select({
        sourceEvaluationCriterionId: exchangeRate.sourceEvaluationCriterionId,
        targetEvaluationCriterionId: exchangeRate.targetEvaluationCriterionId,
        multiplier: exchangeRate.multiplier,
        status: exchangeRate.status,
        version: exchangeRate.version,
      })
      .from(exchangeRate)
      .innerJoin(source, eq(source.id, exchangeRate.sourceEvaluationCriterionId))
      .where(
        and(
          inArray(exchangeRate.targetEvaluationCriterionId, managedCriterionIds),
          or(eq(source.isPublic, true), manageableBy(this.db, userId, source.organizationId)),
        ),
      )
      .orderBy(
        asc(exchangeRate.sourceEvaluationCriterionId),
        asc(exchangeRate.targetEvaluationCriterionId),
      );
  }
}
