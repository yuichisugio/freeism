import { OAUTH_CLIENT_ADMIN_ROLE } from "../../domain/oauth-clients/oauth-client";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import { addTargetAdmin, type TargetAdminChangeDependencies } from "../target-admins/target-admins";
import {
  findManagedOAuthClient,
  type OAuthClientAdminView,
  type OAuthClientManagementDependencies,
} from "./find-managed-oauth-client";

/**
 * クライアントに管理者を追加し、追加した管理者と、新しく追加したかを返す。
 * 追加の条件と判定の順は、`addTargetAdmin`に従う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1oauth-clientsclientidadmins
 * @see ../../http/routes/oauth-client-admin-routes.worker.test.ts
 */
export async function addOAuthClientAdmin(
  dependencies: OAuthClientManagementDependencies &
    Pick<TargetAdminChangeDependencies, "notifications"> & { logWriter: LogWriter },
  {
    clientId,
    actorId,
    userId,
    audit,
  }: { clientId: string; actorId: string; userId: string; audit: AuditContext },
): Promise<{ admin: OAuthClientAdminView; created: boolean }> {
  return runAudited(
    dependencies.logWriter,
    { ...audit, operation: "addOAuthClientAdmin", resourceType: "OAUTH_CLIENT" },
    async () => {
      const { client } = await findManagedOAuthClient(dependencies, { clientId, actorId });
      const { admin, created } = await addTargetAdmin(dependencies, {
        organizationId: client.organizationId,
        target: { type: "OAUTH_CLIENT", id: clientId },
        userId,
        role: OAUTH_CLIENT_ADMIN_ROLE,
      });
      return { admin: { userId: admin.userId, name: admin.name, addedAt: admin.addedAt }, created };
    },
  );
}
