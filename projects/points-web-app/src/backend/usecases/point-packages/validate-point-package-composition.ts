import {
  componentKeyOf,
  normalizeComponentWeights,
  type PointPackageComponent,
  type PointPackageStatus,
} from "../../domain/point-packages/point-package";
import {
  expandPointPackage,
  type PointPackageVersionSource,
} from "../../domain/point-packages/point-package-expansion";
import type { PointPackageRepository } from "../ports/point-package-repository";
import { UsecaseError, type UsecaseFieldError } from "../usecase-error";

/**
 * 保存する構成の検証の条件。
 * `keptComponents`は、更新前の最新のバージョンの構成とし、作成では空にする。
 * 時刻はUnixミリ秒とする。
 */
export interface CompositionValidation {
  pointPackageId: string;
  status: PointPackageStatus;
  components: readonly PointPackageComponent[];
  keptComponents: readonly PointPackageComponent[];
  actorId: string;
  now: number;
}

/**
 * 構成の検証で読む、構成要素の情報と子パッケージのバージョン・構成。
 * 1件の保存では保存先そのものを渡し、CSVではファイルの変更後の構成を重ねたものを渡す。
 */
export type PointPackageCompositionSource = Pick<PointPackageRepository, "findComponentTargets"> &
  PointPackageVersionSource;

/**
 * 保存する全構成を検証し、割合を最大公約数で正規化した構成を返す。
 * 同じ種類・IDの重複、使えない要素、循環、展開の上限を、`VALIDATION_FAILED`の`errors[].code`で返す。
 * 新しく追加できるのは公開要素と操作者が管理できる非公開要素とし、更新前の最新のバージョンにある要素は非公開でも残せる。
 * 展開は保存する構成から現在の時刻で行い、停止中のパッケージも含めて検証する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1point-packages
 * @see ../../http/routes/point-package-routes.worker.test.ts
 */
export async function validatePointPackageComposition(
  pointPackages: PointPackageCompositionSource,
  { pointPackageId, status, components, keptComponents, actorId, now }: CompositionValidation,
): Promise<PointPackageComponent[]> {
  throwIfAny(findDuplicates(components));

  const targets = await pointPackages.findComponentTargets(actorId, components);
  const keptKeys = new Set(keptComponents.map(componentKeyOf));
  throwIfAny(
    components.flatMap((component, index) => {
      const key = componentKeyOf(component);
      const target = targets.get(key);
      const available =
        target !== undefined && (target.isPublic || target.manageable || keptKeys.has(key));
      return available ? [] : [componentError(index, component, "UNAVAILABLE")];
    }),
  );

  const normalized = normalizeComponentWeights(components);
  if (normalized === null) throw limitExceeded();
  const expansion = await expandPointPackage(
    pointPackages,
    { id: pointPackageId, status, components: normalized },
    { referenceAt: now, excludesInactivePackages: false },
  );
  if (!expansion.ok && expansion.reason === "CYCLE_DETECTED") {
    const index = expansion.componentIndex;
    throwIfAny([componentError(index, components[index]!, "CYCLE_DETECTED")]);
  }
  if (!expansion.ok) throw limitExceeded();
  return normalized;
}

// --------------------------------------------------

/**
 * 構成の誤りの種類ごとの、`errors[].code`と説明文。
 */
const COMPONENT_ERRORS = {
  DUPLICATED: {
    code: "POINT_PACKAGE_COMPONENT_DUPLICATED",
    message: "Remove the duplicate component.",
  },
  UNAVAILABLE: {
    code: "POINT_PACKAGE_COMPONENT_UNAVAILABLE",
    message: "Choose an available component.",
  },
  CYCLE_DETECTED: {
    code: "POINT_PACKAGE_CYCLE_DETECTED",
    message: "Remove the circular reference.",
  },
} as const;

/**
 * 同じ種類・IDが先に現れた要素の、2件目以降の誤りを返す。
 */
function findDuplicates(components: readonly PointPackageComponent[]): UsecaseFieldError[] {
  const seen = new Set<string>();
  return components.flatMap((component, index) => {
    const key = componentKeyOf(component);
    if (!seen.has(key)) {
      seen.add(key);
      return [];
    }
    return [componentError(index, component, "DUPLICATED")];
  });
}

/**
 * 構成要素のIDの項目を`field`とする、構成の誤りを作る。
 * `field`は`components.3.pointPackageId`のような項目のパスとする。
 */
function componentError(
  index: number,
  component: PointPackageComponent,
  kind: keyof typeof COMPONENT_ERRORS,
): UsecaseFieldError {
  const idField = component.type === "AXIS" ? "evaluationCriterionId" : "pointPackageId";
  return { field: `components.${index}.${idField}`, ...COMPONENT_ERRORS[kind] };
}

/**
 * 構成の誤りがあれば、まとめて`VALIDATION_FAILED`で拒否する。
 */
function throwIfAny(errors: UsecaseFieldError[]): void {
  if (errors.length > 0) throw new UsecaseError("VALIDATION_FAILED", { errors });
}

/**
 * 展開で辿る構成行、または割合の安全整数の範囲を超えた構成の誤りを作る。
 */
function limitExceeded(): UsecaseError {
  return new UsecaseError("VALIDATION_FAILED", {
    errors: [
      {
        field: "components",
        code: "POINT_PACKAGE_LIMIT_EXCEEDED",
        message: "Reduce the components or the weights.",
      },
    ],
  });
}
