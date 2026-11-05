import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import {
  removeTargetAdmin,
  type TargetAdminChangeDependencies,
} from "../target-admins/target-admins";
import {
  findManagedPointPackage,
  type PointPackageManagementDependencies,
} from "./find-managed-point-package";

/**
 * パッケージの管理者を解除する。
 * 自分の`userId`の指定は本人の退出とし、解除の条件は`removeTargetAdmin`に従う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#delete-apiv1point-packagespointpackageidadminsuserid
 * @see ../../http/routes/point-package-admin-routes.worker.test.ts
 */
export async function removePointPackageAdmin(
  dependencies: PointPackageManagementDependencies &
    Pick<TargetAdminChangeDependencies, "notifications"> & { logWriter: LogWriter },
  {
    id,
    actorId,
    userId,
    audit,
  }: { id: string; actorId: string; userId: string; audit: AuditContext },
): Promise<void> {
  await runAudited(
    dependencies.logWriter,
    { ...audit, operation: "removePointPackageAdmin", resourceType: "POINT_PACKAGE" },
    async () => {
      const { pointPackage, access } = await findManagedPointPackage(dependencies, {
        id,
        actorId,
      });
      await removeTargetAdmin(dependencies, {
        organizationId: pointPackage.organizationId,
        target: { type: "POINT_PACKAGE", id },
        access,
        userId,
      });
    },
  );
}
