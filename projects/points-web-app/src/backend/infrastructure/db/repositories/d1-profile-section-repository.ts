import { and, asc, count, eq, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { ACCOUNTS_PROVIDER_ID_PREFIX } from "../../../domain/accounts-connections/accounts-connection";
import {
  accountsProfileUrlOf,
  type ExternalAccount,
  provisionStatusOf,
  toExternalAccountView,
} from "../../../domain/accounts-links/external-account";
import { describeAutoDistributionSetting } from "../../../domain/auto-distribution/auto-distribution-setting";
import { formatAmount } from "../../../domain/money/amount";
import { anonymousNameOf, isAnonymized } from "../../../domain/point-packages/point-package";
import {
  isAmountPublic,
  type PointAccountSummary,
  spendableBalanceOf,
} from "../../../domain/points/point-account";
import type {
  ProfileConnectionItem,
  ProfilePointItem,
  ProfilePointPackages,
  ProfileSectionRepository,
  ProfileSectionScope,
} from "../../../usecases/ports/profile-section-repository";
import { toRfc3339 } from "../../../domain/time/rfc3339";
import { accountsConnection } from "../schema/accounts-connection";
import { account } from "../schema/auth";
import { autoDistributionTargetVersion } from "../schema/auto-distribution-setting";
import { pointPackage } from "../schema/point-package";
import { pointAccount } from "../schema/point-ledger";
import { latestVersionIdOf, selectLatestVersion } from "./d1-auto-distribution-setting-repository";
import { D1PointAccountRepository } from "./d1-point-account-repository";
import { manageableBy } from "./manageable-sql";

/**
 * プロフィールのポイント一覧・公式パッケージ・連携情報の区画を、D1から読む。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#利用者のプロフィール取得api
 */
export class D1ProfileSectionRepository implements ProfileSectionRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  /**
   * 本人には全口座を、他人には公開の評価軸で金額のどちらかを公開した口座だけを、評価軸ID昇順に返す。
   * 他人には非公開の金額を省き、使える額は残高を返す場合だけ返す。
   * @see ../../../http/routes/user-profile-routes.worker.test.ts
   */
  async listPoints({ userId, viewerId }: ProfileSectionScope): Promise<ProfilePointItem[]> {
    const accounts = await new D1PointAccountRepository(this.db).listByUser(userId);
    return accounts.flatMap((account) => {
      const item = describePointItem(account, viewerId === userId);
      return item === null ? [] : [item];
    });
  }

  /**
   * 最新の設定のバージョンの登録を表示順に返す。
   * 閲覧者が管理できない非公開パッケージは、一覧の位置の匿名名で返し、IDは本人にだけ返す。
   * @see ../../../http/routes/user-profile-routes.worker.test.ts
   */
  async findPointPackages({
    userId,
    viewerId,
  }: ProfileSectionScope): Promise<ProfilePointPackages> {
    const [versions, rows] = await this.db.batch([
      selectLatestVersion(this.db, userId),
      this.db
        .select({
          pointPackageId: autoDistributionTargetVersion.pointPackageId,
          weight: autoDistributionTargetVersion.weight,
          name: pointPackage.name,
          isPublic: pointPackage.isPublic,
          manageable: manageableBy(this.db, viewerId, pointPackage.organizationId).as("manageable"),
        })
        .from(autoDistributionTargetVersion)
        .innerJoin(pointPackage, eq(pointPackage.id, autoDistributionTargetVersion.pointPackageId))
        .where(
          eq(
            autoDistributionTargetVersion.autoDistributionSettingVersionId,
            latestVersionIdOf(userId),
          ),
        )
        .orderBy(asc(autoDistributionTargetVersion.displayOrder)),
    ]);
    const [version] = versions;
    const { enabled, distributionBasis, distributionValue, effectiveAt } =
      describeAutoDistributionSetting(version === undefined ? null : { ...version, targets: [] });
    return {
      autoDistributionEnabled: enabled,
      distributionBasis,
      distributionValue,
      effectiveAt,
      items: rows.map((row, index) => {
        const anonymized = isAnonymized({
          isPublic: row.isPublic,
          manageable: row.manageable === 1,
        });
        return {
          pointPackageId: anonymized && viewerId !== userId ? null : row.pointPackageId,
          anonymized,
          name: anonymized ? anonymousNameOf(index, "PACKAGE") : row.name,
          weight: row.weight,
        };
      }),
    };
  }

  /**
   * 標準Accountの行を接続先と結合して、Accounts連携だけを連携の作成日時・IDの昇順に返す。
   * 本人には全連携を連携ID・情報提供状態・取得日時とともに返し、他人には提供中の連携だけを返す。
   * @see ../../../http/routes/user-profile-routes.worker.test.ts
   */
  async listConnections({
    userId,
    viewerId,
  }: ProfileSectionScope): Promise<ProfileConnectionItem[]> {
    const isOwner = userId === viewerId;
    const rows = await selectAccountsLinks(this.db, userId, isOwner);
    return rows.map((row) => describeAccountsLink(row, isOwner));
  }

  /**
   * 指定した評価軸のすべてに、本人の口座の行があるかを判定する。
   * 評価軸のIDは重複なく渡す。
   */
  async holdsPoints(userId: string, evaluationCriterionIds: readonly string[]): Promise<boolean> {
    const row = await this.db
      .select({ count: count() })
      .from(pointAccount)
      .where(
        and(
          eq(pointAccount.userId, userId),
          sql`${pointAccount.evaluationCriterionId} IN (SELECT value FROM json_each(${JSON.stringify(evaluationCriterionIds)}))`,
        ),
      )
      .get();
    return row!.count === evaluationCriterionIds.length;
  }
}

// --------------------------------------------------

/**
 * 標準Accountの行を接続先と結合して、Accounts連携だけを連携の作成日時・IDの昇順に読む問い合わせを作る。
 * 本人以外には、提供中の連携だけを読む。
 * プロフィールの連携情報と、JSONエクスポートで使う。
 */
export function selectAccountsLinks(db: DrizzleD1Database, userId: string, isOwner: boolean) {
  return db
    .select({
      id: account.id,
      accountsOrigin: accountsConnection.origin,
      accountsServiceName: accountsConnection.displayName,
      accountsUserId: account.accountId,
      externalAccounts: account.externalAccountsJson,
      externalAccountsFetchedAt: account.externalAccountsFetchedAt,
    })
    .from(account)
    .innerJoin(
      accountsConnection,
      eq(account.providerId, sql`${ACCOUNTS_PROVIDER_ID_PREFIX} || ${accountsConnection.id}`),
    )
    .where(
      and(
        eq(account.userId, userId),
        isOwner ? undefined : sql`json_array_length(${account.externalAccountsJson}) > 0`,
      ),
    )
    .orderBy(asc(account.createdAt), asc(account.id));
}

/**
 * `selectAccountsLinks()`で読んだ行を、連携情報の1件にする。
 * 連携行のID・情報提供状態・取得日時は、本人にだけ返す。
 */
export function describeAccountsLink(
  row: {
    id: string;
    accountsOrigin: string;
    accountsServiceName: string;
    accountsUserId: string;
    externalAccounts: unknown;
    externalAccountsFetchedAt: Date | null;
  },
  isOwner: boolean,
): ProfileConnectionItem {
  const externalAccounts = row.externalAccounts as ExternalAccount[] | null;
  const item = {
    accountsOrigin: row.accountsOrigin,
    accountsServiceName: row.accountsServiceName,
    accountsUserId: row.accountsUserId,
    accountsProfileUrl: accountsProfileUrlOf(row.accountsOrigin, row.accountsUserId),
    externalAccounts: externalAccounts?.map(toExternalAccountView) ?? null,
  };
  if (!isOwner) return item;
  return {
    ...item,
    id: row.id,
    provisionStatus: provisionStatusOf(externalAccounts),
    externalAccountsFetchedAt:
      row.externalAccountsFetchedAt === null
        ? null
        : toRfc3339(row.externalAccountsFetchedAt.getTime()),
  };
}

// --------------------------------------------------

/**
 * 口座を、閲覧者に見せてよい金額だけを持つポイント一覧の1件にする。
 * 本人以外に見せる金額が1つもない口座は、`null`とする。
 */
export function describePointItem(
  account: PointAccountSummary,
  isOwner: boolean,
): ProfilePointItem | null {
  const showsBalance = isOwner || isAmountPublic(account, "BALANCE");
  const showsEvaluationTotal = isOwner || isAmountPublic(account, "EVALUATION_TOTAL");
  if (!showsBalance && !showsEvaluationTotal) return null;
  return {
    evaluationCriterionId: account.evaluationCriterionId,
    name: account.name,
    status: account.status,
    isBalancePublic: account.isBalancePublic,
    isEvaluationTotalPublic: account.isEvaluationTotalPublic,
    ...(showsBalance ? { balance: formatAmount(account.balance) } : {}),
    ...(showsEvaluationTotal ? { evaluationTotal: formatAmount(account.evaluationTotal) } : {}),
    minimumUnit: formatAmount(account.minimumUnit),
    ...(showsBalance
      ? { spendableBalance: formatAmount(spendableBalanceOf(account.balance, account.minimumUnit)) }
      : {}),
  };
}
