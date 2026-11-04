import type {
  AutoDistributionSettings,
  AutoDistributionSettingVersion,
} from "../../domain/auto-distribution/auto-distribution-setting";

/**
 * 本人の自動分配設定のバージョンと登録の保存先。
 * 保存の競合は検査せず、あとから保存した内容を確定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export interface AutoDistributionSettingRepository {
  /**
   * 本人の最新のバージョンを、登録を表示順に並べて返す。
   * 設定がなければ`null`を返す。
   */
  findLatest(userId: string): Promise<AutoDistributionSettingVersion | null>;

  /**
   * 新しいバージョンと登録を1つの原子処理で追加し、追加したバージョンを返す。
   * 登録の配分割合は正規化済みとし、時刻はUnixミリ秒とする。
   */
  addVersion(
    userId: string,
    settings: AutoDistributionSettings,
    effectiveAt: number,
  ): Promise<AutoDistributionSettingVersion>;

  /**
   * 指定したバージョンの登録の表示順を、`pointPackageIds`の順へ書き換える。
   * `pointPackageIds`は、そのバージョンの登録と同じパッケージの集合とする。
   */
  reorder(versionId: string, pointPackageIds: readonly string[]): Promise<void>;
}
