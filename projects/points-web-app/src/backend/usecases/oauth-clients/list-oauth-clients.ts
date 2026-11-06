import {
  describeOAuthClient,
  type OAuthClientManagementDependencies,
  type OAuthClientView,
} from "./find-managed-oauth-client";

/**
 * 1ページのクライアントの件数。
 */
const PAGE_SIZE = 20;

/**
 * 操作者が管理できるクライアントを、登録日時の新しい順、同じ時刻はClient IDの順に20件ずつ返す。
 * `appAdmin`には全クライアント、それ以外には本人が管理者として所属するクライアントを返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1oauth-clients
 * @see ../../http/routes/oauth-client-routes.worker.test.ts
 */
export async function listOAuthClients(
  { oauthClients, admins }: OAuthClientManagementDependencies,
  { actorId, page }: { actorId: string; page: number },
): Promise<{ items: OAuthClientView[]; page: number; pageSize: number; hasNext: boolean }> {
  const { items, hasNext } = await oauthClients.list(actorId, { page, pageSize: PAGE_SIZE });
  const adminsByOrganization = await admins.listAdminsByOrganization(
    items.map((client) => client.organizationId),
  );
  return {
    items: items.map((client) =>
      describeOAuthClient(client, adminsByOrganization.get(client.organizationId) ?? []),
    ),
    page,
    pageSize: PAGE_SIZE,
    hasNext,
  };
}
