import type { GithubProfile, GoogleProfile } from "better-auth/social-providers";
import { describe, expect, it } from "vite-plus/test";

import { type AuthConfig, createAuthOptions, parseBetterAuthSecrets } from "./auth-options";

/**
 * 代用メールの確認に使う認証設定の値。
 */
const AUTH_CONFIG: AuthConfig = {
  APP_ENV: "local",
  APP_ORIGIN: "http://localhost:3000",
  BETTER_AUTH_SECRETS: "1:unit-test-secret-value-at-least-32-characters",
  GOOGLE_CLIENT_ID: "unit-test-google-client-id",
  GOOGLE_CLIENT_SECRET: "unit-test-google-client-secret",
  GITHUB_CLIENT_ID: "unit-test-github-client-id",
  GITHUB_CLIENT_SECRET: "unit-test-github-client-secret",
  ACCOUNTS_KEY_ENCRYPTION_KEY: "dW5pdC10ZXN0LWtleS1lbmNyeXB0aW9uLWtleS0zMmI=",
};

/**
 * 認証設定の`mapProfileToUser`で、Google・GitHubの初回登録の代用メールを作る。
 */
async function substituteEmailOf(
  providerId: "google" | "github",
  accountId: string,
  secrets = AUTH_CONFIG.BETTER_AUTH_SECRETS,
): Promise<string> {
  const { socialProviders } = createAuthOptions(
    { ...AUTH_CONFIG, BETTER_AUTH_SECRETS: secrets },
    {
      accountsConnections: { findActiveSecret: async () => null },
      notifications: { saveAdminRoleChange: async () => {} },
      oauthClients: { countManagedClients: async () => 0 },
    },
  );
  const user =
    providerId === "google"
      ? await socialProviders.google.mapProfileToUser({ sub: accountId } as GoogleProfile)
      : await socialProviders.github.mapProfileToUser({ id: accountId } as GithubProfile);
  return user.email;
}

/**
 * 鍵を使わない`SHA-256("<providerId>:<accountId>")`の16進数を返す。
 */
async function unkeyedHashOf(providerId: string, accountId: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${providerId}:${accountId}`),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

describe("parseBetterAuthSecrets", () => {
  it("書いた順に、先頭を現在の鍵とする版付きの鍵の一覧を返す", () => {
    expect(
      parseBetterAuthSecrets(
        "2:current-secret-at-least-32-characters,1:previous-secret-at-least-32-characters",
      ),
    ).toEqual([
      { value: "current-secret-at-least-32-characters", version: 2 },
      { value: "previous-secret-at-least-32-characters", version: 1 },
    ]);
  });

  it.each([
    "",
    "missing-version-separator",
    "01:secret-value-at-least-32-characters",
    "1:short",
    "1:secret-value-at-least-32-characters,1:another-secret-at-least-32-characters",
  ])("形式に合わない %j は例外にする", (input) => {
    expect(() => parseBetterAuthSecrets(input)).toThrow("BETTER_AUTH_SECRETS");
  });
});

/**
 * 初回登録で作る代用メールを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
describe("代用メール", () => {
  it("同じ認証元アカウントでは、同じ`.invalid`の代用メールを作る", async () => {
    const email = await substituteEmailOf("github", "58000001");

    expect(email).toMatch(/^[0-9a-f]{64}@users\.points\.invalid$/);
    expect(await substituteEmailOf("github", "58000001")).toBe(email);
  });

  it("認証元の種類かアカウントIDが違えば、別の代用メールを作る", async () => {
    const emails = [
      await substituteEmailOf("github", "58000001"),
      await substituteEmailOf("github", "58000002"),
      await substituteEmailOf("google", "58000001"),
    ];

    expect(new Set(emails).size).toBe(3);
  });

  it("鍵を使わないハッシュとは一致せず、現在の鍵が違えば別の代用メールになる", async () => {
    const email = await substituteEmailOf("github", "58000001");
    const otherSecretEmail = await substituteEmailOf(
      "github",
      "58000001",
      "1:another-unit-test-secret-at-least-32-characters",
    );

    expect(email).not.toBe(`${await unkeyedHashOf("github", "58000001")}@users.points.invalid`);
    expect(otherSecretEmail).not.toBe(email);
  });
});
