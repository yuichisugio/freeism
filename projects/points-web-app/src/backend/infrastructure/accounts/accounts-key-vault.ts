import type {
  AccountsConnectionKeys,
  AccountsPublicJwk,
} from "../../usecases/ports/accounts-gateway";
import { decodeBase64Url, encodeBase64Url } from "./base64url";

/**
 * 接続先の秘密鍵の用途。
 */
export type AccountsKeyPurpose = "signing" | "dpop";

/**
 * 復号して読み込んだ鍵。
 * 秘密鍵は取り出せない形で読み込み、公開鍵はDPoP proofの`jwk`を作るため取り出せる形にする。
 */
export interface AccountsKeyPair {
  kid: string;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
}

/**
 * 保存済みの公開JWKと、秘密鍵の暗号文。
 */
export interface SealedAccountsKey {
  publicJwk: AccountsPublicJwk;
  ciphertext: string;
}

/**
 * AES-GCMのIVの長さ（bytes）。
 */
const IV_BYTE_LENGTH = 12;

/**
 * このisolateで読み込んだ暗号化鍵。
 * 同じsecretの間は、要求ごとに読み込み直さない。
 */
let cachedKeyEncryptionKey: { secret: string; key: Promise<CryptoKey> } | undefined;

/**
 * `ACCOUNTS_KEY_ENCRYPTION_KEY`を、このisolateで1回だけ読み込む。
 */
export function loadAccountsKeyEncryptionKey(secretBase64: string): Promise<CryptoKey> {
  if (cachedKeyEncryptionKey?.secret !== secretBase64) {
    cachedKeyEncryptionKey = {
      secret: secretBase64,
      key: importAccountsKeyEncryptionKey(secretBase64),
    };
  }
  return cachedKeyEncryptionKey.key;
}

/**
 * `ACCOUNTS_KEY_ENCRYPTION_KEY`（32バイトのbase64）を、AES-256-GCMの鍵として読み込む。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 * @see ./accounts-key-vault.test.ts
 */
export async function importAccountsKeyEncryptionKey(secretBase64: string): Promise<CryptoKey> {
  const bytes = Uint8Array.from(atob(secretBase64), (character) => character.charCodeAt(0));
  if (bytes.byteLength !== 32) {
    throw new Error("ACCOUNTS_KEY_ENCRYPTION_KEY must be 32 bytes encoded in base64.");
  }
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/**
 * 接続先の署名用とDPoP用のEd25519鍵を別々に作り、秘密鍵を暗号化する。
 * @see ./accounts-key-vault.test.ts
 */
export async function createAccountsConnectionKeys(
  kek: CryptoKey,
  connectionId: string,
): Promise<AccountsConnectionKeys> {
  const [signing, dpop] = await Promise.all([
    createSealedKey(kek, connectionId, "signing"),
    createSealedKey(kek, connectionId, "dpop"),
  ]);
  return {
    signingPublicJwk: signing.publicJwk,
    signingPrivateKeyCiphertext: signing.ciphertext,
    dpopPublicJwk: dpop.publicJwk,
    dpopPrivateKeyCiphertext: dpop.ciphertext,
  };
}

/**
 * 暗号文を復号し、公開JWKと合わせて鍵として読み込む。
 * 接続先・用途・暗号化鍵のいずれかが暗号化したときと異なれば、復号に失敗して例外を投げる。
 * @see ./accounts-key-vault.test.ts
 */
export async function openAccountsConnectionKey(
  kek: CryptoKey,
  connectionId: string,
  purpose: AccountsKeyPurpose,
  { publicJwk, ciphertext }: SealedAccountsKey,
): Promise<AccountsKeyPair> {
  const [iv = "", sealed = ""] = ciphertext.split(".");
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: decodeBase64Url(iv),
      additionalData: additionalDataOf(connectionId, purpose),
    },
    kek,
    decodeBase64Url(sealed),
  );
  const { kty, crv, x, kid } = publicJwk;
  const d = new TextDecoder().decode(plaintext);
  const [privateKey, publicKey] = await Promise.all([
    crypto.subtle.importKey("jwk", { kty, crv, x, d }, "Ed25519", false, ["sign"]),
    crypto.subtle.importKey("jwk", { kty, crv, x }, "Ed25519", true, ["verify"]),
  ]);
  return { kid, privateKey, publicKey };
}

// --------------------------------------------------

/**
 * Ed25519鍵を作り、公開JWKと、秘密鍵の`d`の暗号文を返す。
 * `kid`はJWK Thumbprint（RFC 7638、SHA-256）にする。
 */
async function createSealedKey(
  kek: CryptoKey,
  connectionId: string,
  purpose: AccountsKeyPurpose,
): Promise<SealedAccountsKey> {
  const keyPair = (await crypto.subtle.generateKey("Ed25519", true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const { x = "", d = "" } = await crypto.subtle.exportKey("jwk", keyPair.privateKey);
  const thumbprint = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify({ crv: "Ed25519", kty: "OKP", x })),
  );
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTE_LENGTH));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: additionalDataOf(connectionId, purpose) },
    kek,
    new TextEncoder().encode(d),
  );
  return {
    publicJwk: {
      kty: "OKP",
      crv: "Ed25519",
      x,
      kid: encodeBase64Url(new Uint8Array(thumbprint)),
      alg: "EdDSA",
      use: "sig",
    },
    ciphertext: `${encodeBase64Url(iv)}.${encodeBase64Url(new Uint8Array(sealed))}`,
  };
}

/**
 * 暗号文を接続先と用途へ結び付けるAAD。
 * 別の接続先・用途の暗号文に差し替えると、復号に失敗する。
 */
function additionalDataOf(
  connectionId: string,
  purpose: AccountsKeyPurpose,
): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`accounts-connection:${connectionId}:${purpose}`);
}
