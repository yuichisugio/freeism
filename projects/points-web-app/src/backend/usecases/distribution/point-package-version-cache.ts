import { POINT_PACKAGE_COMPONENT_LIMIT } from "../../domain/point-packages/point-package";
import type {
  PointPackageVersionComponent,
  PointPackageVersionHeader,
  PointPackageVersionSource,
} from "../../domain/point-packages/point-package-expansion";

/**
 * 子パッケージのバージョンと構成の読み出し先を包み、読んだ結果を覚えて同じパッケージ・バージョンを読み直さない読み出し先。
 * 1つの元取引の分配と、パッケージのCSVの1回の計画で作り、全段階・全行で同じ基準時刻のバージョンを使い回す。
 * 基準時刻ごとには覚え分けないため、別の基準時刻では使わない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#設定履歴と子パッケージのバージョン管理
 */
export class PointPackageVersionCache implements PointPackageVersionSource {
  readonly #versions = new Map<string, PointPackageVersionHeader | null>();
  readonly #components = new Map<string, PointPackageVersionComponent[]>();

  constructor(private readonly source: PointPackageVersionSource) {}

  async listEffectiveVersions(
    pointPackageIds: readonly string[],
    referenceAt: number,
  ): Promise<PointPackageVersionHeader[]> {
    const missing = pointPackageIds.filter((id) => !this.#versions.has(id));
    if (missing.length > 0) {
      const loaded = new Map(
        (await this.source.listEffectiveVersions(missing, referenceAt)).map((version) => [
          version.pointPackageId,
          version,
        ]),
      );
      for (const id of missing) this.#versions.set(id, loaded.get(id) ?? null);
    }
    return pointPackageIds.flatMap((id) => this.#versions.get(id) ?? []);
  }

  /**
   * まだ読んでいないバージョンの構成は、`limit`によらず全件を読んで覚え、覚えた構成から`limit`件までを返す。
   * 1つのバージョンの直接の構成は上限件数以下のため、全件はバージョンの数×上限件数以下になる。
   */
  async listComponents(
    versionIds: readonly string[],
    limit: number,
  ): Promise<PointPackageVersionComponent[]> {
    const missing = versionIds.filter((id) => !this.#components.has(id));
    if (missing.length > 0) {
      const loaded = Map.groupBy(
        await this.source.listComponents(missing, missing.length * POINT_PACKAGE_COMPONENT_LIMIT),
        (component) => component.pointPackageVersionId,
      );
      for (const id of missing) this.#components.set(id, loaded.get(id) ?? []);
    }
    return versionIds.flatMap((id) => this.#components.get(id)!).slice(0, limit);
  }
}
