import { describe, expect, it } from "vite-plus/test";

import { encodeBase64Url } from "./base64url";
import {
  createAccountsConnectionKeys,
  importAccountsKeyEncryptionKey,
  openAccountsConnectionKey,
} from "./accounts-key-vault";

/**
 * テスト用の暗号化鍵（32バイトのbase64）。
 */
const KEY_ENCRYPTION_KEY = btoa("k".repeat(32));
const OTHER_KEY_ENCRYPTION_KEY = btoa("o".repeat(32));

/**
 * 公開JWKで、署名を検証する。
 */
async function verifySignature(
  publicJwk: JsonWebKey,
  signature: ArrayBuffer,
  data: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  const { kty, crv, x } = publicJwk;
  const key = await crypto.subtle.importKey("jwk", { kty, crv, x }, "Ed25519", false, ["verify"]);
  return crypto.subtle.verify("Ed25519", key, signature, data);
}

/**
 * 接続先の鍵の生成・暗号化・復号を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 */
describe("接続先の鍵の保管", () => {
  it("署名用とDPoP用の別々のEd25519鍵を作り、`kid`をJWK Thumbprintにする", async () => {
    const kek = await importAccountsKeyEncryptionKey(KEY_ENCRYPTION_KEY);

    const keys = await createAccountsConnectionKeys(kek, "acon_1");

    expect(keys.signingPublicJwk).toMatchObject({ kty: "OKP", crv: "Ed25519", alg: "EdDSA" });
    expect(keys.signingPublicJwk).not.toHaveProperty("d");
    expect(keys.dpopPublicJwk.x).not.toBe(keys.signingPublicJwk.x);
    const { crv, kty, x } = keys.signingPublicJwk;
    const thumbprint = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify({ crv, kty, x })),
    );
    expect(keys.signingPublicJwk.kid).toBe(encodeBase64Url(new Uint8Array(thumbprint)));
  });

  it("暗号文を復号した秘密鍵で、公開JWKで検証できる署名を作れる", async () => {
    const kek = await importAccountsKeyEncryptionKey(KEY_ENCRYPTION_KEY);
    const keys = await createAccountsConnectionKeys(kek, "acon_1");
    const data = new TextEncoder().encode("points");

    const signing = await openAccountsConnectionKey(kek, "acon_1", "signing", {
      publicJwk: keys.signingPublicJwk,
      ciphertext: keys.signingPrivateKeyCiphertext,
    });
    const dpop = await openAccountsConnectionKey(kek, "acon_1", "dpop", {
      publicJwk: keys.dpopPublicJwk,
      ciphertext: keys.dpopPrivateKeyCiphertext,
    });

    expect(signing.kid).toBe(keys.signingPublicJwk.kid);
    const signature = await crypto.subtle.sign("Ed25519", signing.privateKey, data);
    expect(await verifySignature(keys.signingPublicJwk, signature, data)).toBe(true);
    const dpopSignature = await crypto.subtle.sign("Ed25519", dpop.privateKey, data);
    expect(await verifySignature(keys.dpopPublicJwk, dpopSignature, data)).toBe(true);
    expect(dpop.publicKey.extractable).toBe(true);
    expect(signing.privateKey.extractable).toBe(false);
  });

  it("別の接続先・別の用途・別の暗号化鍵では復号できない", async () => {
    const kek = await importAccountsKeyEncryptionKey(KEY_ENCRYPTION_KEY);
    const keys = await createAccountsConnectionKeys(kek, "acon_1");
    const signing = {
      publicJwk: keys.signingPublicJwk,
      ciphertext: keys.signingPrivateKeyCiphertext,
    };

    await expect(openAccountsConnectionKey(kek, "acon_2", "signing", signing)).rejects.toThrow();
    await expect(openAccountsConnectionKey(kek, "acon_1", "dpop", signing)).rejects.toThrow();
    const otherKek = await importAccountsKeyEncryptionKey(OTHER_KEY_ENCRYPTION_KEY);
    await expect(
      openAccountsConnectionKey(otherKek, "acon_1", "signing", signing),
    ).rejects.toThrow();
  });

  it("暗号化鍵は32バイトの値だけを受け付ける", async () => {
    await expect(importAccountsKeyEncryptionKey(btoa("k".repeat(16)))).rejects.toThrow();
  });
});
