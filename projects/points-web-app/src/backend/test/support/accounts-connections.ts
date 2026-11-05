import { env } from "cloudflare:workers";

import { providerIdOf } from "../../domain/accounts-connections/accounts-connection";
import { createHttpAccountsGateway } from "../../infrastructure/accounts/http-accounts-gateway";
import type { FakeAccounts } from "./fake-accounts";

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
  const clientId = `client-${id}`;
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
 * 本人とAccountsのユーザーの連携（標準Accountの行）を、連携の手順を通さずにD1へ入れる。
 */
export async function insertAccountsLink({
  userId,
  connectionId,
  accountsUserId,
}: {
  userId: string;
  connectionId: string;
  accountsUserId: string;
}): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, 0, 0)`,
  )
    .bind(crypto.randomUUID(), accountsUserId, providerIdOf(connectionId), userId)
    .run();
}
