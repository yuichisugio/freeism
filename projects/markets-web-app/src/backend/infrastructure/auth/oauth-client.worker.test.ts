import { verifyDpopProof } from "better-auth/oauth2";
import { env } from "cloudflare:workers";
import { calculateJwkThumbprint } from "jose";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { useMockNetwork } from "../../test/support/login-providers.ts";
import { createAccountsServer } from "../../test/support/oauth-server.ts";
import { readAccountsClient, readPointsClients } from "./oauth-client-config.ts";
import { createDpopProof, discoverOAuthServer, requestTokens } from "./oauth-client.ts";

/**
 * PointsとAccountsへの、OAuthクライアントとしての要求を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthクライアントと鍵
 */

const network = useMockNetwork();

describe("トークンの要求", () => {
  it("利用者のいないclient_credentialsでも、クライアント認証とDPoPを付けて取得できる", async () => {
    const accounts = createAccountsServer();
    network.use(...accounts.handlers);
    const client = readAccountsClient(env);

    const { token_endpoint } = await discoverOAuthServer(client);
    const tokens = await requestTokens(client, token_endpoint, {
      grant_type: "client_credentials",
      scope: "accounts:read",
    });

    expect(tokens.accessToken).toBe(accounts.issued[0]!.accessToken);
    expect(Object.fromEntries(accounts.tokenRequests[0]!)).toMatchObject({
      grant_type: "client_credentials",
      scope: "accounts:read",
    });
  });

  it("失敗の応答を、エラーコードと待ち時間を持つ例外にする", async () => {
    const accounts = createAccountsServer();
    network.use(...accounts.handlers);
    accounts.interceptTokenRequest = () =>
      HttpResponse.json(
        { error: "invalid_scope" },
        { status: 400, headers: { "Retry-After": "3" } },
      );

    await expect(
      requestTokens(readAccountsClient(env), accounts.metadata.token_endpoint, {}),
    ).rejects.toMatchObject({ code: "invalid_scope", retryAfter: "3" });
  });
});

it("DPoP proofを、秘密鍵を含めず、送信のたびに別のものとして作る", async () => {
  const [client] = readPointsClients(env);
  const { dpopPrivateKeyJwk } = client!;
  const target = {
    method: "POST",
    url: "http://localhost:3000/api/v1/settlement-debits",
    accessToken: "access",
  };

  const proofs = await Promise.all([
    createDpopProof(dpopPrivateKeyJwk, target),
    createDpopProof(dpopPrivateKeyJwk, target),
  ]);

  const { kty, crv, x } = dpopPrivateKeyJwk;
  const expectedJkt = await calculateJwkThumbprint({ kty, crv, x });
  const verified = await Promise.all(
    proofs.map((proofJwt) =>
      verifyDpopProof({ ...target, proofJwt, expectedJkt, signingAlgorithms: ["EdDSA"] }),
    ),
  );
  expect(verified[0]!.jti).not.toBe(verified[1]!.jti);
  expect(atob(proofs[0]!.split(".")[0]!)).not.toContain('"d"');
});

describe("接続先の設定の検証", () => {
  it("鍵のないPointsの接続先を拒否する", () => {
    expect(() => readPointsClients({ ...env, POINTS_PROVIDER_KEYS: "{}" })).toThrow();
  });

  it.each([
    ["秘密の値がない", { d: undefined }],
    ["アルゴリズムが違う", { alg: "ES256" }],
    ["鍵のIDがない", { kid: undefined }],
  ])("%s鍵を拒否する", (_, change) => {
    const keys = JSON.parse(env.ACCOUNTS_PROVIDER_KEYS);
    const invalidKeys = { ...keys, dpopPrivateKeyJwk: { ...keys.dpopPrivateKeyJwk, ...change } };
    expect(() =>
      readAccountsClient({ ...env, ACCOUNTS_PROVIDER_KEYS: JSON.stringify(invalidKeys) }),
    ).toThrow();
  });
});
