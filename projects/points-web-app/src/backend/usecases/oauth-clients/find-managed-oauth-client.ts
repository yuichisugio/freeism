import type { OAuthClient, OAuthClientStatus } from "../../domain/oauth-clients/oauth-client";
import { toRfc3339 } from "../../domain/time/rfc3339";
import type { OAuthClientRepository } from "../ports/oauth-client-repository";
import type {
  TargetAccess,
  TargetAdmin,
  TargetAdminRepository,
} from "../ports/target-admin-repository";
import { canManage } from "../target-admins/target-admins";
import { UsecaseError } from "../usecase-error";

/**
 * OAuthクライアントの管理操作が使う保存先。
 */
export interface OAuthClientManagementDependencies {
  oauthClients: OAuthClientRepository;
  admins: TargetAdminRepository;
}

/**
 * クライアントの管理者の1人の表示。
 */
export interface OAuthClientAdminView {
  userId: string;
  name: string;
  addedAt: string;
}

/**
 * 一覧・登録・更新で共通の、クライアントの表示。
 * `jwks`は公開鍵だけを持つ。
 */
export interface OAuthClientView {
  clientId: string;
  name: string;
  uri: string | null;
  description: string | null;
  redirectUris: string[];
  jwks: OAuthClient["jwks"];
  status: OAuthClientStatus;
  createdAt: string;
  updatedAt: string;
  admins: OAuthClientAdminView[];
}

/**
 * 操作者が管理するクライアントと、操作者の管理権限を返す。
 * 存在しないクライアントは`RESOURCE_NOT_FOUND`、管理できない操作者には`PERMISSION_DENIED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthクライアント管理のapi
 */
export async function findManagedOAuthClient(
  { oauthClients, admins }: OAuthClientManagementDependencies,
  { clientId, actorId }: { clientId: string; actorId: string },
): Promise<{ client: OAuthClient; access: TargetAccess }> {
  const client = await oauthClients.find(clientId);
  if (client === null) throw new UsecaseError("RESOURCE_NOT_FOUND");
  const access = await admins.findAccess(client.organizationId, actorId);
  if (!canManage(access)) throw new UsecaseError("PERMISSION_DENIED");
  return { client, access };
}

/**
 * クライアントを読み直し、管理者を付けた表示を返す。
 * 登録・更新の後の応答に使う。
 */
export async function loadOAuthClientView(
  { oauthClients, admins }: OAuthClientManagementDependencies,
  clientId: string,
): Promise<OAuthClientView> {
  // 呼び出し元が、同じ要求で登録・更新したクライアントを指定する。
  const client = (await oauthClients.find(clientId))!;
  return describeOAuthClient(client, await admins.listAdmins(client.organizationId));
}

/**
 * クライアントと管理者を、応答の表示にする。
 * 管理者は対象の管理者・`appAdmin`へ返すため、非公開の人物も表示する。
 */
export function describeOAuthClient(
  {
    clientId,
    name,
    uri,
    description,
    redirectUris,
    jwks,
    status,
    createdAt,
    updatedAt,
  }: OAuthClient,
  admins: readonly TargetAdmin[],
): OAuthClientView {
  return {
    clientId,
    name,
    uri,
    description,
    redirectUris,
    jwks,
    status,
    createdAt: toRfc3339(createdAt),
    updatedAt: toRfc3339(updatedAt),
    admins: admins.map((admin) => ({
      userId: admin.userId,
      name: admin.name,
      addedAt: toRfc3339(admin.addedAt),
    })),
  };
}
