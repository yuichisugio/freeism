import { generateKeyPairSync, randomUUID } from "node:crypto";

/**
 * PointsかAccountsへ登録するOAuthクライアントの鍵を、環境と接続先ごとに作る。
 * `privateKeys`は`POINTS_PROVIDER_KEYS`・`ACCOUNTS_PROVIDER_KEYS`に置き、`publicJwks`は接続先へ登録する。
 * 秘密鍵を含むため、出力はリポジトリの外のファイルへ書く。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#oauthクライアントと鍵
 */
const client = generateKeyPair();
const dpop = generateKeyPair();
console.log(
  JSON.stringify(
    {
      privateKeys: {
        clientPrivateKeyJwk: client.privateJwk,
        dpopPrivateKeyJwk: dpop.privateJwk,
      },
      publicJwks: { keys: [client.publicJwk] },
    },
    null,
    2,
  ),
);

/** Ed25519の鍵の組を、JWKで作る。 */
function generateKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const attributes = { kid: randomUUID(), alg: "EdDSA", use: "sig" };
  return {
    privateJwk: { ...privateKey.export({ format: "jwk" }), ...attributes },
    publicJwk: { ...publicKey.export({ format: "jwk" }), ...attributes },
  };
}
