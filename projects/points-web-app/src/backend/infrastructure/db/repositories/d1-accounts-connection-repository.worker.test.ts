import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import type { AccountsConnectionStatus } from "../../../domain/accounts-connections/accounts-connection";
import { D1AccountsConnectionRepository } from "./d1-accounts-connection-repository";

const repository = new D1AccountsConnectionRepository(drizzle(env.DB));

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM accounts_connection").run();
});

/**
 * 接続先の行を、指定した状態と作成日時でD1へ入れる。
 */
async function insertConnection(
  id: string,
  status: AccountsConnectionStatus,
  createdAt: number,
): Promise<void> {
  const jwk = { kty: "OKP", crv: "Ed25519", x: id, kid: id, alg: "EdDSA", use: "sig" } as const;
  await repository.create({
    id,
    origin: `https://${id}.example.com`,
    displayName: id,
    clientId: status === "PENDING_CLIENT_REGISTRATION" ? null : `client-${id}`,
    status,
    signingPublicJwk: jwk,
    signingPrivateKeyCiphertext: `signing-${id}`,
    dpopPublicJwk: { ...jwk, kid: `dpop-${id}` },
    dpopPrivateKeyCiphertext: `dpop-${id}`,
    version: 1,
    createdAt,
    updatedAt: createdAt,
  });
}

/**
 * 照合で使う、利用可能な接続先の鍵の一覧を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 */
describe("利用可能な接続先の鍵の一覧", () => {
  it("利用可能な接続先だけを、作成日時・IDの昇順に、要求に使う鍵とともに返す", async () => {
    await insertConnection("acon_c", "ACTIVE", 2);
    await insertConnection("acon_b", "ACTIVE", 1);
    await insertConnection("acon_a", "ACTIVE", 2);
    await insertConnection("acon_pending", "PENDING_CLIENT_REGISTRATION", 0);

    const secrets = await repository.listActiveSecrets();

    expect(secrets.map(({ id }) => id)).toEqual(["acon_b", "acon_a", "acon_c"]);
    expect(secrets[0]).toEqual({
      id: "acon_b",
      origin: "https://acon_b.example.com",
      clientId: "client-acon_b",
      signingPublicJwk: expect.objectContaining({ kid: "acon_b" }),
      signingPrivateKeyCiphertext: "signing-acon_b",
      dpopPublicJwk: expect.objectContaining({ kid: "dpop-acon_b" }),
      dpopPrivateKeyCiphertext: "dpop-acon_b",
    });
  });
});

/**
 * Accounts連携の開始とcallbackで使う、利用可能な接続先1件の鍵を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 */
describe("利用可能な接続先1件の鍵", () => {
  it("利用可能な接続先を、要求に使う鍵とともに返す", async () => {
    await insertConnection("acon_active", "ACTIVE", 0);

    await expect(repository.findActiveSecret("acon_active")).resolves.toEqual({
      id: "acon_active",
      origin: "https://acon_active.example.com",
      clientId: "client-acon_active",
      signingPublicJwk: expect.objectContaining({ kid: "acon_active" }),
      signingPrivateKeyCiphertext: "signing-acon_active",
      dpopPublicJwk: expect.objectContaining({ kid: "dpop-acon_active" }),
      dpopPrivateKeyCiphertext: "dpop-acon_active",
    });
  });

  it.each(["acon_pending", "acon_missing"])(
    "利用可能でない接続先（%s）はnullを返す",
    async (id) => {
      await insertConnection("acon_pending", "PENDING_CLIENT_REGISTRATION", 0);

      await expect(repository.findActiveSecret(id)).resolves.toBeNull();
    },
  );
});
