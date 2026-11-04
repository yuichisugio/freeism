import { asc, eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { describeAutoDistributionSetting } from "../../../domain/auto-distribution/auto-distribution-setting";
import { anonymousNameOf, isAnonymized } from "../../../domain/point-packages/point-package";
import type {
  ProfileConnectionItem,
  ProfilePointItem,
  ProfilePointPackages,
  ProfileSectionRepository,
  ProfileSectionScope,
} from "../../../usecases/ports/profile-section-repository";
import { autoDistributionTargetVersion } from "../schema/auto-distribution-setting";
import { pointPackage } from "../schema/point-package";
import { latestVersionIdOf, selectLatestVersion } from "./d1-auto-distribution-setting-repository";
import { manageableBy } from "./manageable-sql";

/**
 * プロフィールのポイント一覧・公式パッケージ・連携情報の区画を、D1から読む。
 * 評価軸ごとの残高・Accounts連携の表はまだないため、ポイント一覧と連携情報はどの利用者も項目を持たない。
 * それぞれの表を作るときに、その区画の読み出しをここへ加える。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#利用者のプロフィール取得api
 */
export class D1ProfileSectionRepository implements ProfileSectionRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async listPoints(): Promise<ProfilePointItem[]> {
    return [];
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

  async holdsPoints(): Promise<boolean> {
    return false;
  }
}
