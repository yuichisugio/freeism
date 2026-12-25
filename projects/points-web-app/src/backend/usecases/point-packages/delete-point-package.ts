import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import {
  findManagedPointPackage,
  type PointPackageManagementDependencies,
} from "./find-managed-point-package";

/**
 * Points内で参照されていないパッケージを、バージョン・構成・管理者所属・Organizationとともに完全削除する。
 * 子パッケージ本体は残す。
 * 確定時の再検査で参照が残っていれば`POINT_PACKAGE_IN_USE`で拒否する。
 * 削除済みのパッケージへの再送は`RESOURCE_NOT_FOUND`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#delete-apiv1point-packagespointpackageid
 * @see ../../http/routes/point-package-routes.worker.test.ts
 */
export async function deletePointPackage(
  dependencies: PointPackageManagementDependencies & { logWriter: LogWriter },
  {
    id,
    actorId,
    expectedVersion,
    audit,
  }: { id: string; actorId: string; expectedVersion: number; audit: AuditContext },
): Promise<void> {
  await runAudited(
    dependencies.logWriter,
    { ...audit, operation: "deletePointPackage", resourceType: "POINT_PACKAGE" },
    async () => {
      const { pointPackage } = await findManagedPointPackage(dependencies, { id, actorId });
      if (pointPackage.version !== expectedVersion) throw new UsecaseError("VERSION_CONFLICT");
      const deletion = await dependencies.pointPackages.delete(
        pointPackage,
        expectedVersion,
        Date.now(),
      );
      if (deletion === "IN_USE") throw new UsecaseError("POINT_PACKAGE_IN_USE");
      if (deletion === "VERSION_CONFLICT") throw new UsecaseError("VERSION_CONFLICT");
    },
  );
}
