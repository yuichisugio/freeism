import type { OAuthClientSettings } from "../../domain/oauth-clients/oauth-client";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import type { OAuthClientRegistry } from "../ports/oauth-client-repository";
import { runAudited } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import {
  loadOAuthClientView,
  type OAuthClientManagementDependencies,
  type OAuthClientView,
} from "./find-managed-oauth-client";

/**
 * 操作者を管理者とするクライアントを登録し、登録したクライアントを返す。
 * 本人の管理件数が5件未満の場合だけ、Organizationと操作者の管理者所属を先に1つの原子処理で作る。
 * 上限に達していれば`OAUTH_CLIENT_LIMIT_REACHED`とする。
 * 次に、Better Authの標準の登録APIで、そのOrganizationに結び付けてクライアントを登録する。
 * 標準の登録に失敗したら、同じ要求でOrganizationと所属を削除する。
 * 同じセッションの別の登録がactive organizationを選び直し、標準の処理が別のOrganizationに結び付けた場合は、作ったOrganizationに結び付け直す。
 * 標準の登録規則で拒否された登録は`VALIDATION_FAILED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1oauth-clients
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 * @see ../../http/routes/oauth-client-routes.worker.test.ts
 */
export async function createOAuthClient(
  dependencies: OAuthClientManagementDependencies & {
    registry: OAuthClientRegistry;
    logWriter: LogWriter;
  },
  {
    actorId,
    settings,
    audit,
  }: { actorId: string; settings: OAuthClientSettings; audit: AuditContext },
): Promise<OAuthClientView> {
  return runAudited(
    dependencies.logWriter,
    { ...audit, operation: "createOAuthClient", resourceType: "OAUTH_CLIENT" },
    async () => {
      const { oauthClients, registry } = dependencies;
      const organizationId = await oauthClients.reserveOrganization(actorId, Date.now());
      if (organizationId === null) throw new UsecaseError("OAUTH_CLIENT_LIMIT_REACHED");
      let registration: Awaited<ReturnType<OAuthClientRegistry["register"]>>;
      try {
        registration = await registry.register(organizationId, settings);
      } catch (error) {
        await oauthClients.releaseOrganization(organizationId);
        throw error;
      }
      if (registration === "INVALID") {
        await oauthClients.releaseOrganization(organizationId);
        throw new UsecaseError("VALIDATION_FAILED");
      }
      if (registration.referenceId !== organizationId) {
        await oauthClients.attachOrganization(registration.clientId, organizationId);
      }
      return loadOAuthClientView(dependencies, registration.clientId);
    },
  );
}
