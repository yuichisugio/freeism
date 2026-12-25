import * as v from "valibot";

import type {
  AccountsGateway,
  AccountsResult,
  VerifiedAccount,
} from "../../usecases/ports/accounts-gateway.ts";
import { ExternalServiceError } from "../../usecases/ports/external-service-error.ts";
import type { OAuthClient } from "../auth/oauth-client-config.ts";
import { discoverOAuthServer, requestResource, requestTokens } from "../auth/oauth-client.ts";

/**
 * Accountsの資源APIから、本人が提供を許可した外部アカウントを取得する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accountsとの連携と取得
 */
export class AccountsApi implements AccountsGateway {
  readonly #client: OAuthClient;

  constructor(client: OAuthClient) {
    this.#client = client;
  }

  async listVerifiedAccounts(accountsUserId: string): Promise<AccountsResult> {
    const resource = `${this.#client.origin}/api/v1`;
    try {
      const { token_endpoint: tokenEndpoint } = await discoverOAuthServer(this.#client);
      const { accessToken } = await requestTokens(this.#client, tokenEndpoint, {
        grant_type: "client_credentials",
        scope: "identities:read",
        resource,
      });
      const response = await requestResource(this.#client, {
        method: "QUERY",
        url: `${resource}/external-accounts`,
        accessToken: accessToken!,
        body: { accountsUserId },
      });
      // Accountsは、提供中の外部アカウントがない本人と、存在しない本人に404を返す。
      if (response.status === 404) return { outcome: "SUCCEEDED", verifiedAccounts: [] };
      if (response.status !== 200) {
        const failure = v.safeParse(failureSchema, await response.json().catch(() => undefined));
        throw new ExternalServiceError({
          status: response.status,
          code: failure.success ? failure.output.errors[0].code : undefined,
          retryAfter: response.headers.get("Retry-After") ?? undefined,
        });
      }
      const { externalAccounts } = v.parse(externalAccountsSchema, await response.json());
      return {
        outcome: "SUCCEEDED",
        verifiedAccounts: externalAccounts.flatMap((account) => toVerifiedAccount(account) ?? []),
      };
    } catch (cause) {
      const retryAfter = cause instanceof ExternalServiceError ? cause.retryAfter : undefined;
      return { outcome: "UNAVAILABLE", retryAfter, cause };
    }
  }
}

// --------------------------------------------------

/** Accountsの失敗の応答のうち、使う項目だけの定義。 */
const failureSchema = v.object({ errors: v.looseTuple([v.object({ code: v.string() })]) });

/** Accountsの応答のうち、使う項目だけの定義。 */
const externalAccountsSchema = v.object({
  externalAccounts: v.array(
    v.object({
      service: v.nullable(v.string()),
      identifiers: v.array(
        v.variant("type", [
          v.object({ type: v.literal("provider_account") }),
          v.object({
            type: v.literal("provider_username"),
            provider: v.string(),
            username: v.string(),
          }),
          v.object({ type: v.literal("url"), url: v.string() }),
        ]),
      ),
      verifications: v.array(
        v.object({
          method: v.picklist(["oauth", "bidirectional_link", "dns_txt"]),
          verifiedAt: v.nullable(v.pipe(v.string(), v.isoTimestamp())),
        }),
      ),
    }),
  ),
});

type ExternalAccount = v.InferOutput<typeof externalAccountsSchema>["externalAccounts"][number];

/**
 * Accountsの外部アカウント1件から、保存する項目を取り出す。
 * 所有を示す証明がなければ、`undefined`を返す。
 * 1件に別のサービスのユーザー名も入りうるため、`service`と同じサービスのユーザー名だけを使う。
 * リンクの証明は、他人の記事へのコメントでも成立するため、ユーザー名がなければ所有を示すものとしない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#account
 */
function toVerifiedAccount({
  service,
  identifiers,
  verifications,
}: ExternalAccount): VerifiedAccount | undefined {
  const accountName =
    identifiers
      .filter((identifier) => identifier.type === "provider_username")
      .find(({ provider }) => provider === service)?.username ?? null;
  const url = identifiers.find((identifier) => identifier.type === "url")?.url ?? null;
  const proofs = verifications.flatMap(({ method, verifiedAt }) =>
    verifiedAt === null ? [] : [{ method, verifiedAt: Date.parse(verifiedAt) }],
  );
  const isOwned = proofs.some(
    ({ method }) => accountName !== null || method !== "bidirectional_link",
  );
  if (!isOwned) return undefined;
  const firstVerifiedAt = Math.min(...proofs.map(({ verifiedAt }) => verifiedAt));
  return { service, accountName, url, verifiedAt: new Date(firstVerifiedAt).toISOString() };
}
