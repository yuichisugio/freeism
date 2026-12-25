import { describe, expect, it } from "vite-plus/test";

import { PROVIDER_IDS } from "../../../shared/contracts/recipient";
import { isProviderId, normalizeProviderUsername } from "./providers";

/**
 * Provider表とユーザー名の正規化が、Accountsと同じ規則であることを確かめる。
 * @see ../../../../../accounts-web-app/src/backend/domain/identity/providers.test.ts
 * @see ../../../../../accounts-web-app/docs/specification/v0.1/verify-url.ja.md#サービス別の識別
 */
describe("Provider表", () => {
  it("Accountsと同じProvider識別子を持つ", () => {
    expect(PROVIDER_IDS).toEqual([
      "google",
      "github",
      "orcid",
      "gitlab",
      "stackoverflow",
      "qiita",
      "note",
      "zenn",
      "codeberg",
      "x",
      "huggingface",
    ]);
  });

  it("Provider表の値だけを受け付ける", () => {
    expect(isProviderId("orcid")).toBe(true);
    expect(isProviderId("GitHub")).toBe(false);
    expect(isProviderId("example")).toBe(false);
    expect(isProviderId("toString")).toBe(false);
  });

  it.each([
    { provider: "github", username: "Alice", expected: "alice" },
    { provider: "gitlab", username: "Alice", expected: "alice" },
    { provider: "huggingface", username: "Alice", expected: "alice" },
    { provider: "stackoverflow", username: "12345", expected: "12345" },
    { provider: "google", username: "Alice", expected: "Alice" },
    { provider: "orcid", username: "Alice", expected: "Alice" },
  ] as const)(
    "$providerのユーザー名$usernameを$expectedにする",
    ({ provider, username, expected }) => {
      expect(normalizeProviderUsername(provider, username)).toBe(expected);
    },
  );
});
