import { asc, desc, eq, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type {
  AutoDistributionSettings,
  AutoDistributionSettingVersion,
} from "../../../domain/auto-distribution/auto-distribution-setting";
import { createPrefixedId } from "../../../domain/ids/prefixed-id";
import type { AutoDistributionSettingRepository } from "../../../usecases/ports/auto-distribution-setting-repository";
import {
  autoDistributionSettingVersion,
  autoDistributionTargetVersion,
} from "../schema/auto-distribution-setting";

/**
 * D1の`auto_distribution_setting_version`・`auto_distribution_target_version`を保存先とする、本人の自動分配設定の保存先。
 * 登録は件数によらず1つのパラメーターで渡すため、JSONの配列を`json_each()`で展開する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../http/routes/auto-distribution-setting-routes.worker.test.ts
 */
export class D1AutoDistributionSettingRepository implements AutoDistributionSettingRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async findLatest(userId: string): Promise<AutoDistributionSettingVersion | null> {
    const [versions, targets] = await this.db.batch([
      selectLatestVersion(this.db, userId),
      selectLatestTargets(this.db, userId),
    ]);
    const [version] = versions;
    return version === undefined ? null : { ...version, targets };
  }

  async addVersion(
    userId: string,
    settings: AutoDistributionSettings,
    effectiveAt: number,
  ): Promise<AutoDistributionSettingVersion> {
    const id = createPrefixedId("adver");
    const { targets, ...columns } = settings;
    await this.db.batch([
      this.db
        .insert(autoDistributionSettingVersion)
        .values({ id, userId, ...columns, effectiveAt }),
      this.db.insert(autoDistributionTargetVersion).select(
        sql`SELECT ${id}, json_extract(value, '$.pointPackageId'), json_extract(value, '$.weight'), key
        FROM json_each(${JSON.stringify(targets)})`,
      ),
    ]);
    return { id, ...settings, effectiveAt };
  }

  async reorder(versionId: string, pointPackageIds: readonly string[]): Promise<void> {
    await this.db
      .update(autoDistributionTargetVersion)
      .set({
        displayOrder: sql`(SELECT key FROM json_each(${JSON.stringify(pointPackageIds)}) WHERE value = ${autoDistributionTargetVersion.pointPackageId})`,
      })
      .where(eq(autoDistributionTargetVersion.autoDistributionSettingVersionId, versionId));
  }
}

// --------------------------------------------------

/**
 * 本人の最新のバージョンを、登録を除いて読む問い合わせを作る。
 * 設定がなければ結果は0行になる。
 */
export function selectLatestVersion(db: DrizzleD1Database, userId: string) {
  return db
    .select({
      id: autoDistributionSettingVersion.id,
      enabled: autoDistributionSettingVersion.enabled,
      distributionBasis: autoDistributionSettingVersion.distributionBasis,
      distributionValue: autoDistributionSettingVersion.distributionValue,
      effectiveAt: autoDistributionSettingVersion.effectiveAt,
    })
    .from(autoDistributionSettingVersion)
    .where(eq(autoDistributionSettingVersion.userId, userId))
    .orderBy(desc(autoDistributionSettingVersion.effectiveAt))
    .limit(1);
}

/**
 * 本人の最新のバージョンの登録を、表示順に読む問い合わせを作る。
 * 設定の読み出しと、JSONエクスポートで使う。
 */
export function selectLatestTargets(db: DrizzleD1Database, userId: string) {
  return db
    .select({
      pointPackageId: autoDistributionTargetVersion.pointPackageId,
      weight: autoDistributionTargetVersion.weight,
    })
    .from(autoDistributionTargetVersion)
    .where(
      eq(autoDistributionTargetVersion.autoDistributionSettingVersionId, latestVersionIdOf(userId)),
    )
    .orderBy(asc(autoDistributionTargetVersion.displayOrder));
}

/**
 * 本人の最新のバージョンのIDを返す副問い合わせ。
 */
export function latestVersionIdOf(userId: string) {
  return sql`(SELECT ${autoDistributionSettingVersion.id} FROM ${autoDistributionSettingVersion} WHERE ${autoDistributionSettingVersion.userId} = ${userId} ORDER BY ${autoDistributionSettingVersion.effectiveAt} DESC LIMIT 1)`;
}

/**
 * 退会で、本人の自動分配を登録0件・無効のバージョンで解除する問い合わせを作る。
 * 最新のバージョンが有効か、登録か分配する額の決め方を持つときだけ追加し、設定がない・既に解除済みなら何もしない。
 * 決め方と値は組で保存するため、決め方だけを見る。
 * 適用開始時刻は`now`とし、最新のバージョンと同じか前のミリ秒になるときは、その1ミリ秒後にする。
 * 退会の他の変更と同じbatchで確定するため、問い合わせを返す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#退会ボタン
 */
export function clearAutoDistributionQuery(db: DrizzleD1Database, userId: string, now: number) {
  return db.insert(autoDistributionSettingVersion).select(
    sql`SELECT ${createPrefixedId("adver")}, ${userId}, 0, NULL, NULL, max(${now}, latest.effective_at + 1)
    FROM ${autoDistributionSettingVersion} AS latest
    WHERE latest.id = ${latestVersionIdOf(userId)}
      AND (latest.enabled = 1 OR latest.distribution_basis IS NOT NULL OR EXISTS (
        SELECT 1 FROM ${autoDistributionTargetVersion}
        WHERE ${autoDistributionTargetVersion.autoDistributionSettingVersionId} = latest.id
      ))`,
  );
}
