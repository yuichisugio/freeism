import { env } from "cloudflare:workers";

import { providerIdOf } from "../../domain/accounts-connections/accounts-connection";
import { createHttpAccountsGateway } from "../../infrastructure/accounts/http-accounts-gateway";
import type { FakeAccounts } from "./fake-accounts";

/**
 * `insertActiveConnection`で入れた接続先の、Accountsに登録したClient IDを返す。
 */
export function testClientIdOf(connectionId: string): string {
  return `client-${connectionId}`;
}

/**
 * 利用可能な接続先を、管理画面の手順を通さずにD1へ入れ、そのIDを返す。
 * 鍵はPointsの標準の作り方で作り、署名用の公開鍵とClient IDをテスト用のAccountsへ登録する。
 * 照合先の順を確かめるため、作成日時を指定できる。
 */
export async function insertActiveConnection(
  fake: FakeAccounts,
  { createdAt = Date.now() }: { createdAt?: number } = {},
): Promise<string> {
  const id = `acon_${crypto.randomUUID()}`;
  const clientId = testClientIdOf(id);
  const gateway = createHttpAccountsGateway(env, {
    logWriter: { write() {}, audit() {} },
    logContext: { environment: "local" },
  });
  const keys = await gateway.createConnectionKeys(id);
  fake.registerClient(clientId, keys.signingPublicJwk);
  await env.DB.prepare(
    `INSERT INTO accounts_connection
      (id, origin, display_name, client_id, status, signing_public_jwk, signing_private_key_ciphertext,
       dpop_public_jwk, dpop_private_key_ciphertext, version, created_at, updated_at)
    VALUES (?, ?, 'テストのAccounts', ?, 'ACTIVE', ?, ?, ?, ?, 2, ?, ?)`,
  )
    .bind(
      id,
      fake.origin,
      clientId,
      JSON.stringify(keys.signingPublicJwk),
      keys.signingPrivateKeyCiphertext,
      JSON.stringify(keys.dpopPublicJwk),
      keys.dpopPrivateKeyCiphertext,
      createdAt,
      createdAt,
    )
    .run();
  return id;
}

/**
 * 本人とAccountsのユーザーの連携（標準Accountの行）を、連携の手順を通さずにD1へ入れ、連携IDを返す。
 * 外部アカウント一覧と取得日時は、指定しなければ未取得とする。
 */
export async function insertAccountsLink({
  userId,
  connectionId,
  accountsUserId,
  createdAt = 0,
  externalAccounts = null,
  externalAccountsFetchedAt = null,
}: {
  userId: string;
  connectionId: string;
  accountsUserId: string;
  createdAt?: number;
  externalAccounts?: unknown[] | null;
  externalAccountsFetchedAt?: number | null;
}): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO account
      (id, account_id, provider_id, user_id, external_accounts_json, external_accounts_fetched_at,
       created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      accountsUserId,
      providerIdOf(connectionId),
      userId,
      externalAccounts === null ? null : JSON.stringify(externalAccounts),
      externalAccountsFetchedAt,
      createdAt,
      createdAt,
    )
    .run();
  return id;
}
