import { POINT_PACKAGE_ADMIN_ROLE } from "../../domain/point-packages/point-package";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import {
  addTargetAdmin,
  type AdminView,
  type TargetAdminChangeDependencies,
} from "../target-admins/target-admins";
import {
  findManagedPointPackage,
  type PointPackageManagementDependencies,
} from "./find-managed-point-package";

/**
 * パッケージに管理者を追加し、追加した管理者と、新しく追加したかを返す。
 * 追加の条件と判定の順は、`addTargetAdmin`に従う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1point-packagespointpackageidadmins
 * @see ../../http/routes/point-package-admin-routes.worker.test.ts
 */
export async function addPointPackageAdmin(
  dependencies: PointPackageManagementDependencies &
    Pick<TargetAdminChangeDependencies, "notifications"> & { logWriter: LogWriter },
  {
    id,
    actorId,
    userId,
    audit,
  }: { id: string; actorId: string; userId: string; audit: AuditContext },
): Promise<{ admin: AdminView; created: boolean }> {
  return runAudited(
    dependencies.logWriter,
    { ...audit, operation: "addPointPackageAdmin", resourceType: "POINT_PACKAGE" },
    async () => {
      const { pointPackage } = await findManagedPointPackage(dependencies, { id, actorId });
      return addTargetAdmin(dependencies, {
        organizationId: pointPackage.organizationId,
        target: { type: "POINT_PACKAGE", id },
        userId,
        role: POINT_PACKAGE_ADMIN_ROLE,
      });
    },
  );
}
