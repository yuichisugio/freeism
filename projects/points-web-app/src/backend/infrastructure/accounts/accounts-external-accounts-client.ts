import * as v from "valibot";

import type { ExternalAccount } from "../../domain/accounts-links/external-account";
import { AccountsDependencyError } from "../../usecases/ports/accounts-gateway";
import {
  type AccountsResourceRequest,
  assertAccountsAvailable,
  queryAccountsResource,
} from "./accounts-http";

/**
 * 外部アカウントの識別子。
 */
const identifierSchema = v.variant("type", [
  v.object({ type: v.literal("url"), url: v.string() }),
  v.object({ type: v.literal("provider_account"), provider: v.string(), accountId: v.string() }),
  v.object({ type: v.literal("provider_username"), provider: v.string(), username: v.string() }),
]);

/**
 * 外部アカウントの1件。
 * `v.object`は未知の項目を取り除くため、Accountsが項目を足しても契約の項目だけを保存する。
 * @see ../../../../../accounts-web-app/docs/specification/v0.1/main.ja.md
 */
const externalAccountSchema = v.object({
  service: v.nullable(v.string()),
  displayName: v.nullable(v.string()),
  identifiers: v.array(identifierSchema),
  linkedAt: v.nullable(v.string()),
  verificationStatus: v.picklist(["verified", "unverified"]),
  verifications: v.array(
    v.object({
      method: v.picklist(["oauth", "bidirectional_link", "dns_txt"]),
      identifiers: v.array(identifierSchema),
      verifiedAt: v.nullable(v.string()),
      checkedAt: v.nullable(v.string()),
      result: v.picklist(["verified", "not_verified", "indeterminate"]),
      evidenceUrl: v.nullable(v.string()),
    }),
  ),
}) satisfies v.GenericSchema<unknown, ExternalAccount>;

/**
 * 一覧取得APIの成功の応答。
 */
const externalAccountListSchema = v.object({
  accountsOrigin: v.string(),
  accountsUserId: v.string(),
  externalAccounts: v.array(externalAccountSchema),
});

/**
 * 一覧取得API（`QUERY {origin}/api/v1/external-accounts`）で、Accountsユーザーの提供中の外部アカウントを返す。
 * 404（対象のユーザーがいないか提供中でない）は、空の一覧とする。
 * 応答のoriginとユーザーIDが要求と合わなければ`INVALID_RESPONSE`で失敗する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携情報の更新と公開
 * @see ./http-accounts-gateway.worker.test.ts
 */
export async function listAccountsExternalAccounts(
  request: AccountsResourceRequest,
  accountsUserId: string,
): Promise<ExternalAccount[]> {
  const response = assertAccountsAvailable(
    await queryAccountsResource(request, "/external-accounts", { accountsUserId }),
  );
  switch (response.status) {
    case 200:
      break;
    case 404:
      return [];
    case 401:
    case 403:
      throw new AccountsDependencyError("CLIENT_UNAUTHORIZED");
    case 400:
    case 413:
    case 415:
      throw new AccountsDependencyError("UNAVAILABLE");
    default:
      throw new AccountsDependencyError("INVALID_RESPONSE");
  }
  const body: unknown = await response.json().catch(() => undefined);
  const parsed = v.safeParse(externalAccountListSchema, body);
  if (
    !parsed.success ||
    parsed.output.accountsOrigin !== request.endpoint.origin ||
    parsed.output.accountsUserId !== accountsUserId
  ) {
    throw new AccountsDependencyError("INVALID_RESPONSE");
  }
  return parsed.output.externalAccounts;
}
