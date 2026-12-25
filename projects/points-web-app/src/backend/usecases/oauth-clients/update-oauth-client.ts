import type { OAuthClientPatch } from "../../domain/oauth-clients/oauth-client";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import type { OAuthClientRegistry } from "../ports/oauth-client-repository";
import { runAudited } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import {
  findManagedOAuthClient,
  loadOAuthClientView,
  type OAuthClientManagementDependencies,
  type OAuthClientView,
} from "./find-managed-oauth-client";

/**
 * クライアントの指定した項目を更新し、更新後のクライアントを返す。
 * 所属する管理者の更新は、Better Authの標準の更新APIで行い、標準の登録規則で拒否された更新は`VALIDATION_FAILED`とする。
 * 所属していない`appAdmin`は利用状態だけを変更でき、ほかの項目を含む要求は`PERMISSION_DENIED`とする。
 * 利用状態が変わった場合だけ、共同管理者と関係ユーザーへ通知する。
 * 所属する管理者の変更では、標準の更新を確定した後に通知を保存し、所属していない`appAdmin`の変更では、更新と通知を1つの原子処理で保存する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1oauth-clientsclientid
 * @see ../../http/routes/oauth-client-routes.worker.test.ts
 */
export async function updateOAuthClient(
  dependencies: OAuthClientManagementDependencies & {
    registry: OAuthClientRegistry;
    logWriter: LogWriter;
  },
  {
    clientId,
    actorId,
    patch,
    audit,
  }: { clientId: string; actorId: string; patch: OAuthClientPatch; audit: AuditContext },
): Promise<OAuthClientView> {
  const { view } = await runAudited(
    dependencies.logWriter,
    { ...audit, operation: "updateOAuthClient", resourceType: "OAUTH_CLIENT" },
    async () => {
      const { client, access } = await findManagedOAuthClient(dependencies, { clientId, actorId });
      const now = Date.now();
      const statusChanged = patch.status !== undefined && patch.status !== client.status;
      if (access.isAdmin) {
        const updated = await dependencies.registry.update(client, patch);
        if (updated === "INVALID") throw new UsecaseError("VALIDATION_FAILED");
        if (statusChanged) {
          await dependencies.oauthClients.saveStatusNotification(clientId, patch.status!, now);
        }
      } else {
        const { status, ...others } = patch;
        if (status === undefined || Object.keys(others).length > 0) {
          throw new UsecaseError("PERMISSION_DENIED");
        }
        await dependencies.oauthClients.saveStatus(clientId, status, now, statusChanged);
      }
      return {
        view: await loadOAuthClientView(dependencies, clientId),
        statusChange: statusChanged
          ? { previousStatus: client.status, nextStatus: patch.status }
          : {},
      };
    },
    ({ statusChange }) => statusChange,
  );
  return view;
}
