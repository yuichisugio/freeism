import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import {
  findManagedOAuthClient,
  type OAuthClientManagementDependencies,
} from "./find-managed-oauth-client";

/**
 * クライアントを、Organization・管理者所属とともに完全に削除する。
 * 削除する直前の関係で、共同管理者と関係ユーザーへの通知を同じ原子処理で保存する。
 * 同意とTokenは、外部キーの`CASCADE`で削除される。
 * 削除済みのクライアントは`RESOURCE_NOT_FOUND`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#delete-apiv1oauth-clientsclientid
 * @see ../../http/routes/oauth-client-routes.worker.test.ts
 */
export async function deleteOAuthClient(
  dependencies: OAuthClientManagementDependencies & { logWriter: LogWriter },
  { clientId, actorId, audit }: { clientId: string; actorId: string; audit: AuditContext },
): Promise<void> {
  await runAudited(
    dependencies.logWriter,
    { ...audit, operation: "deleteOAuthClient", resourceType: "OAUTH_CLIENT" },
    async () => {
      const { client } = await findManagedOAuthClient(dependencies, { clientId, actorId });
      if (!(await dependencies.oauthClients.delete(client, Date.now()))) {
        throw new UsecaseError("RESOURCE_NOT_FOUND");
      }
    },
  );
}
