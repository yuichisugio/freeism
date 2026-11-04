import { and, asc, count, eq, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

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
import { autoDistributionTargetVersion } from "../schema/auto-distribution-setting";
import { pointPackage } from "../schema/point-package";
import { pointAccount } from "../schema/point-ledger";
import { latestVersionIdOf, selectLatestVersion } from "./d1-auto-distribution-setting-repository";
import { D1PointAccountRepository } from "./d1-point-account-repository";
import { manageableBy } from "./manageable-sql";

/**
 * プロフィールのポイント一覧・公式パッケージ・連携情報の区画を、D1から読む。
 * Accounts連携の表はまだないため、連携情報はどの利用者も項目を持たない。
 * 連携の表を作るときに、その区画の読み出しをここへ加える。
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

  async listConnections(): Promise<ProfileConnectionItem[]> {
    return [];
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
 * 口座を、閲覧者に見せてよい金額だけを持つポイント一覧の1件にする。
 * 本人以外に見せる金額が1つもない口座は、`null`とする。
 */
function describePointItem(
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
