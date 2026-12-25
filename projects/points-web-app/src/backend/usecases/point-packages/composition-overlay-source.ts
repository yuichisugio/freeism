import {
  POINT_PACKAGE_COMPONENT_LIMIT,
  type PointPackageComponent,
  type PointPackageStatus,
} from "../../domain/point-packages/point-package";
import type { PointPackageVersionSource } from "../../domain/point-packages/point-package-expansion";
import type { ComponentTarget } from "../ports/point-package-repository";
import type { PointPackageCompositionSource } from "./validate-point-package-composition";

/**
 * まとめて保存する予定のパッケージの、利用状態と全構成。
 * 構成の割合は正規化したものとする。
 */
export interface PlannedComposition {
  status: PointPackageStatus;
  components: readonly PointPackageComponent[];
}

/**
 * 構成の検証で読む情報に、まとめて保存する予定のパッケージの構成を重ねたものを作る。
 * 構成要素の情報は、全件の分を先に用意した`targets`を返す。
 * 予定のパッケージは、予定の利用状態と構成を持つ合成したバージョン`planned:<ID>`を返し、それ以外は`source`から読む。
 * CSVのまとめての更新と、設定復元の作成・更新で使う。
 * @see ./validate-point-package-composition.ts
 */
export function compositionOverlaySourceOf(
  source: PointPackageVersionSource,
  targets: Map<string, ComponentTarget>,
  planned: ReadonlyMap<string, PlannedComposition>,
): PointPackageCompositionSource {
  const versionIdOf = (pointPackageId: string) => `planned:${pointPackageId}`;
  const componentsByVersion = new Map(
    [...planned].map(([id, { components }]) => [versionIdOf(id), components]),
  );
  return {
    findComponentTargets: async () => targets,
    listEffectiveVersions: async (pointPackageIds, referenceAt) => {
      const stored = pointPackageIds.filter((id) => !planned.has(id));
      return [
        ...pointPackageIds.flatMap((id) => {
          const composition = planned.get(id);
          return composition === undefined
            ? []
            : [
                {
                  id: versionIdOf(id),
                  pointPackageId: id,
                  status: composition.status,
                  effectiveAt: referenceAt,
                },
              ];
        }),
        ...(stored.length > 0 ? await source.listEffectiveVersions(stored, referenceAt) : []),
      ];
    },
    listComponents: async (versionIds, limit) => {
      const stored = versionIds.filter((id) => !componentsByVersion.has(id));
      return [
        ...versionIds.flatMap((pointPackageVersionId) =>
          (componentsByVersion.get(pointPackageVersionId) ?? []).map((component) => ({
            ...component,
            pointPackageVersionId,
          })),
        ),
        ...(stored.length > 0 ? await source.listComponents(stored, limit) : []),
      ].slice(0, limit);
    },
  };
}

/**
 * 構成から辿れる子パッケージのバージョンと構成を、階層ごとにまとめて読む。
 * 読んだ結果は、`source`が包むキャッシュに覚えさせる。
 * 保存する予定のパッケージは、`source`が重ねた予定の構成から辿る。
 */
export async function prefetchChildPackages(
  source: PointPackageVersionSource,
  components: readonly PointPackageComponent[],
  referenceAt: number,
): Promise<void> {
  const visited = new Set<string>();
  let frontier = components;
  while (true) {
    const ids = [
      ...new Set(
        frontier.flatMap((component) =>
          component.type === "PACKAGE" && !visited.has(component.id) ? [component.id] : [],
        ),
      ),
    ];
    if (ids.length === 0) return;
    for (const id of ids) visited.add(id);
    const versions = await source.listEffectiveVersions(ids, referenceAt);
    frontier = await source.listComponents(
      versions.map((version) => version.id),
      versions.length * POINT_PACKAGE_COMPONENT_LIMIT,
    );
  }
}
