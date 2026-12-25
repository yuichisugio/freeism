import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import {
  removeTargetAdmin,
  type TargetAdminChangeDependencies,
} from "../target-admins/target-admins";
import {
  findManagedOAuthClient,
  type OAuthClientManagementDependencies,
} from "./find-managed-oauth-client";

/**
 * クライアントの管理者を解除する。
 * 自分の`userId`の指定は本人の退出とし、解除の条件は`removeTargetAdmin`に従う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#delete-apiv1oauth-clientsclientidadminsuserid
 * @see ../../http/routes/oauth-client-admin-routes.worker.test.ts
 */
export async function removeOAuthClientAdmin(
  dependencies: OAuthClientManagementDependencies &
    Pick<TargetAdminChangeDependencies, "notifications"> & { logWriter: LogWriter },
  {
    clientId,
    actorId,
    userId,
    audit,
  }: { clientId: string; actorId: string; userId: string; audit: AuditContext },
): Promise<void> {
  await runAudited(
    dependencies.logWriter,
    { ...audit, operation: "removeOAuthClientAdmin", resourceType: "OAUTH_CLIENT" },
    async () => {
      const { client } = await findManagedOAuthClient(dependencies, { clientId, actorId });
      await removeTargetAdmin(dependencies, {
        organizationId: client.organizationId,
        target: { type: "OAUTH_CLIENT", id: clientId },
        userId,
      });
    },
  );
}
