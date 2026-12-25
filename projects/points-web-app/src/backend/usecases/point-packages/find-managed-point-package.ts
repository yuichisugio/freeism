import type { PointPackage } from "../../domain/point-packages/point-package";
import type { PointPackageRepository } from "../ports/point-package-repository";
import type { TargetAccess, TargetAdminRepository } from "../ports/target-admin-repository";
import { canManage } from "../target-admins/target-admins";
import { UsecaseError } from "../usecase-error";

/**
 * パッケージの管理操作が使う保存先。
 */
export interface PointPackageManagementDependencies {
  pointPackages: PointPackageRepository;
  admins: TargetAdminRepository;
}

/**
 * 操作者が管理するパッケージと、操作者の管理権限を返す。
 * 存在しないパッケージは`RESOURCE_NOT_FOUND`とする。
 * 管理できない操作者には、非公開のパッケージなら`RESOURCE_NOT_FOUND`、公開のパッケージなら`PERMISSION_DENIED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの管理api
 */
export async function findManagedPointPackage(
  { pointPackages, admins }: PointPackageManagementDependencies,
  { id, actorId }: { id: string; actorId: string },
): Promise<{ pointPackage: PointPackage; access: TargetAccess }> {
  const pointPackage = await pointPackages.find(id);
  if (pointPackage === null) throw new UsecaseError("RESOURCE_NOT_FOUND");
  const access = await admins.findAccess(pointPackage.organizationId, actorId);
  if (!canManage(access)) {
    throw new UsecaseError(pointPackage.isPublic ? "PERMISSION_DENIED" : "RESOURCE_NOT_FOUND");
  }
  return { pointPackage, access };
}
