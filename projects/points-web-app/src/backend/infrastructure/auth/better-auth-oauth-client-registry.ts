import { isAPIError } from "better-auth/api";

import {
  applicationTypeOf,
  type OAuthClient,
  type OAuthClientPatch,
  type OAuthClientSettings,
} from "../../domain/oauth-clients/oauth-client";
import type { OAuthClientRegistry } from "../../usecases/ports/oauth-client-repository";
import type { getAuth } from "./auth";

/**
 * 操作者のCookieセッションで、Better Authの標準の`adminCreateOAuthClient`・`adminUpdateOAuthClient`を呼ぶ登録先。
 * 標準の`clientReference`はセッションのactive organizationを返すため、呼ぶ前に標準の`setActiveOrganization`で対象のOrganizationを選ぶ。
 * 操作者のセッションのactive organizationが変わるが、Pointsはこの値をクライアントの登録・更新のほかで読まない。
 * 標準の登録規則による拒否（`400`）は、`INVALID`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthクライアント管理のapi
 * @see ../../http/routes/oauth-client-routes.worker.test.ts
 */
export class BetterAuthOAuthClientRegistry implements OAuthClientRegistry {
  private readonly headers: Headers;

  constructor(
    private readonly auth: ReturnType<typeof getAuth>,
    requestHeaders: Headers,
  ) {
    this.headers = new Headers({ cookie: requestHeaders.get("cookie") ?? "" });
  }

  /**
   * 登録するクライアントは、`private_key_jwt`で認証し、resourceによらずDPoPの鍵に結び付くTokenだけを受け取る。
   */
  async register(
    organizationId: string,
    { name, uri, description, redirectUris, jwks }: OAuthClientSettings,
  ): Promise<{ clientId: string; referenceId: string | null } | "INVALID"> {
    return this.rejectingInvalid(async () => {
      await this.selectOrganization(organizationId);
      const client = await this.auth.api.adminCreateOAuthClient({
        headers: this.headers,
        body: {
          client_name: name,
          ...(uri === null ? {} : { client_uri: uri }),
          redirect_uris: redirectUris,
          application_type: applicationTypeOf(redirectUris),
          token_endpoint_auth_method: "private_key_jwt",
          jwks,
          dpop_bound_access_tokens: true,
          metadata: { description },
        },
      });
      return { clientId: client.client_id, referenceId: client.reference_id ?? null };
    });
  }

  /**
   * 説明文は標準の`metadata`を置き換えて保存する。
   * 説明文の削除は`description: null`を保存する。
   */
  async update(
    client: OAuthClient,
    { name, uri, description, redirectUris, status }: OAuthClientPatch,
  ): Promise<"UPDATED" | "INVALID"> {
    return this.rejectingInvalid(async () => {
      await this.selectOrganization(client.organizationId);
      await this.auth.api.adminUpdateOAuthClient({
        headers: this.headers,
        body: {
          client_id: client.clientId,
          update: {
            ...(name === undefined ? {} : { client_name: name }),
            ...(uri === undefined ? {} : { client_uri: uri }),
            ...(description === undefined ? {} : { metadata: { description } }),
            ...(redirectUris === undefined
              ? {}
              : { redirect_uris: redirectUris, application_type: applicationTypeOf(redirectUris) }),
            ...(status === undefined ? {} : { disabled: status === "INACTIVE" }),
          },
        },
      });
      return "UPDATED" as const;
    });
  }

  /**
   * 操作者のセッションのactive organizationを、対象のOrganizationにする。
   */
  private async selectOrganization(organizationId: string): Promise<void> {
    await this.auth.api.setActiveOrganization({ headers: this.headers, body: { organizationId } });
  }

  /**
   * 標準の登録規則による拒否を`INVALID`にし、ほかの失敗はそのまま投げる。
   */
  private async rejectingInvalid<T>(run: () => Promise<T>): Promise<T | "INVALID"> {
    try {
      return await run();
    } catch (error) {
      if (isAPIError(error) && error.status === "BAD_REQUEST") return "INVALID";
      throw error;
    }
  }
}
