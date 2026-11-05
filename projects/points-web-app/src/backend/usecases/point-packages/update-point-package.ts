import {
  componentKeyOf,
  hasSameComposition,
  type PointPackage,
  type PointPackageComponent,
  type PointPackageSettings,
} from "../../domain/point-packages/point-package";
import { nextEffectiveAt } from "../../domain/versioning/effective-version";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import type { PointPackageCompositionChange } from "../ports/point-package-repository";
import { runAudited } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import type { PointPackageRevision } from "./create-point-package";
import {
  findManagedPointPackage,
  type PointPackageManagementDependencies,
} from "./find-managed-point-package";
import { validatePointPackageComposition } from "./validate-point-package-composition";

/**
 * パッケージの設定と構成を、指定した項目だけ置き換える。
 * 利用停止・再開は`status`、公開範囲は`isPublic`の変更とし、`components`は全構成の置き換えとする。
 * 構成（種類・ID・正規化した割合）か利用状態が変わる場合は新しいバージョンを足し、表示順だけの変更は最新のバージョンの表示順を書き換える。
 * 成功した更新は、変更のない値の指定でも`version`を1増やす。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1point-packagespointpackageid
 * @see ../../http/routes/point-package-routes.worker.test.ts
 */
export async function updatePointPackage(
  dependencies: PointPackageManagementDependencies & { logWriter: LogWriter },
  {
    id,
    actorId,
    expectedVersion,
    patch,
    audit,
  }: {
    id: string;
    actorId: string;
    expectedVersion: number;
    patch: Partial<PointPackageSettings>;
    audit: AuditContext;
  },
): Promise<PointPackageRevision> {
  const { revision } = await runAudited(
    dependencies.logWriter,
    { ...audit, operation: "updatePointPackage", resourceType: "POINT_PACKAGE" },
    async () => {
      const { pointPackage } = await findManagedPointPackage(dependencies, { id, actorId });
      if (pointPackage.version !== expectedVersion) throw new UsecaseError("VERSION_CONFLICT");
      const now = Date.now();
      const status = patch.status ?? pointPackage.status;
      const components =
        patch.components === undefined
          ? pointPackage.components
          : await validatePointPackageComposition(dependencies.pointPackages, {
              pointPackageId: id,
              status,
              components: patch.components,
              keptComponents: pointPackage.components,
              actorId,
              now,
            });
      const saved = await dependencies.pointPackages.update({
        id,
        expectedVersion,
        settings: { ...pointPackage, ...patch, components },
        actorId,
        now,
        statusChanged: status !== pointPackage.status,
        compositionChange: compositionChangeOf(pointPackage, { status, components }, now),
      });
      if (!saved) throw new UsecaseError("VERSION_CONFLICT");
      return {
        revision: { id, version: expectedVersion + 1 },
        statusChange:
          status === pointPackage.status
            ? {}
            : { previousStatus: pointPackage.status, nextStatus: status },
      };
    },
    ({ statusChange }) => statusChange,
  );
  return revision;
}

// --------------------------------------------------

/**
 * 更新前のパッケージと更新後の利用状態・構成から、バージョンへの反映のしかたを決める。
 * CSVのまとめての更新も同じ決め方を使う。
 */
export function compositionChangeOf(
  current: PointPackage,
  next: Pick<PointPackageSettings, "status" | "components">,
  now: number,
): PointPackageCompositionChange {
  if (next.status !== current.status || !hasSameComposition(current.components, next.components)) {
    return {
      kind: "NEW_VERSION",
      effectiveAt: nextEffectiveAt(now, current.latestVersion.effectiveAt),
    };
  }
  return hasSameOrder(current.components, next.components)
    ? null
    : { kind: "REORDER", versionId: current.latestVersion.id };
}

/**
 * 同じ要素の構成で、表示順も同じかを判定する。
 */
function hasSameOrder(
  current: readonly PointPackageComponent[],
  next: readonly PointPackageComponent[],
): boolean {
  return next.every(
    (component, index) => componentKeyOf(component) === componentKeyOf(current[index]!),
  );
}
