import { describe, expect, it } from "vite-plus/test";

import {
  type ExternalAccount,
  accountsProfileUrlOf,
  provisionStatusOf,
  toExternalAccountView,
} from "./external-account";

/**
 * Accountsから取得して保存する外部アカウントの例。
 */
const GITHUB_ACCOUNT: ExternalAccount = {
  service: "github",
  displayName: "Alice",
  identifiers: [
    { type: "provider_account", provider: "github", accountId: "123456789" },
    { type: "url", url: "https://github.com/alice" },
  ],
  linkedAt: "2026-09-01T00:00:00Z",
  verificationStatus: "verified",
  verifications: [
    {
      method: "bidirectional_link",
      identifiers: [{ type: "url", url: "https://github.com/alice" }],
      verifiedAt: "2026-09-02T00:00:00Z",
      checkedAt: "2026-09-03T00:00:00Z",
      result: "verified",
      evidenceUrl: "https://github.com/alice",
    },
  ],
};

/**
 * 外部アカウント一覧の公開の形と、情報提供状態を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携情報の更新と公開
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#利用者のプロフィール取得api
 */
describe("外部アカウント", () => {
  it("公開の形は、証明方法の直近の検証日時・結果・証拠URLと、証明ごとの識別子を含めない", () => {
    expect(toExternalAccountView(GITHUB_ACCOUNT)).toEqual({
      service: "github",
      displayName: "Alice",
      identifiers: GITHUB_ACCOUNT.identifiers,
      verificationStatus: "verified",
      verifications: [{ method: "bidirectional_link", verifiedAt: "2026-09-02T00:00:00Z" }],
      linkedAt: "2026-09-01T00:00:00Z",
    });
  });

  it.each([
    ["未取得", null, null],
    ["空の一覧", [], "NOT_PROVIDED"],
    ["1件以上の一覧", [GITHUB_ACCOUNT], "PROVIDED"],
  ] as const)("%sの情報提供状態は%sとする", (_, externalAccounts, status) => {
    expect(provisionStatusOf(externalAccounts)).toBe(status);
  });

  it("AccountsのプロフィールURLは、ユーザーIDをURLの1区切りとしてエスケープする", () => {
    expect(accountsProfileUrlOf("https://accounts.example.com", "user/1 ?")).toBe(
      "https://accounts.example.com/profiles/user%2F1%20%3F",
    );
  });
});
