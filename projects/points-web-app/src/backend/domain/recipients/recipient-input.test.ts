import { describe, expect, it } from "vite-plus/test";

import { recipientKeyOf } from "../distribution/recipient-key";
import {
  accountsIdentifiersOf,
  type RecipientInput,
  recipientInputColumns,
  recipientInputOfColumns,
  recipientOf,
  type StoredRecipientInputColumns,
} from "./recipient-input";

/**
 * 宛先の列がどれも`NULL`の行。
 */
const EMPTY_RECIPIENT_COLUMNS: StoredRecipientInputColumns = {
  recipientType: null,
  recipientProfileUrls: null,
  recipientAccountsOrigin: null,
  recipientAccountsUserId: null,
  recipientProvider: null,
  recipientProviderAccountId: null,
  recipientProviderUsername: null,
};

/**
 * 宛先の入力から、受取先キー・保存する列・Accountsへ送る識別子を作ることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#宛先の指定
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 */
describe("宛先の入力", () => {
  describe("受取先", () => {
    it("URL候補は正規化して重複を除き、昇順に並べる", () => {
      const recipient = recipientOf({
        type: "URL",
        profileUrls: [
          "https://GitHub.com/bob",
          "https://github.com/alice#top",
          "https://github.com/bob",
        ],
      });

      expect(recipient).toEqual({
        type: "URL",
        profileUrls: ["https://github.com/alice", "https://github.com/bob"],
      });
      expect(recipientKeyOf(recipient)).toBe(
        'URL:["https://github.com/alice","https://github.com/bob"]',
      );
    });

    it("Accounts originはURL Standardの直列化で比べる", () => {
      expect(
        recipientOf({
          type: "ACCOUNTS_USER",
          accountsOrigin: "HTTPS://Accounts.Example.com:443/",
          accountsUserId: "user123",
        }),
      ).toEqual({
        type: "ACCOUNTS_USER",
        accountsOrigin: "https://accounts.example.com",
        accountsUserId: "user123",
      });
    });

    it("ユーザー名はProvider表の規則で正規化し、固有IDは入力のまま使う", () => {
      expect(
        recipientOf({ type: "PROVIDER_USERNAME", provider: "github", providerUsername: "Alice" }),
      ).toEqual({ type: "PROVIDER_USERNAME", provider: "github", providerUsername: "alice" });
      expect(
        recipientOf({ type: "PROVIDER_ACCOUNT", provider: "github", providerAccountId: "0012345" }),
      ).toEqual({ type: "PROVIDER_ACCOUNT", provider: "github", providerAccountId: "0012345" });
    });
  });

  describe("保存する列", () => {
    it.each<[RecipientInput, ReturnType<typeof recipientInputColumns>]>([
      [
        { type: "URL", profileUrls: ["https://GitHub.com/Alice", "https://github.com/alice"] },
        {
          recipientType: "URL",
          recipientProfileUrls: ["https://GitHub.com/Alice", "https://github.com/alice"],
        },
      ],
      [
        {
          type: "ACCOUNTS_USER",
          accountsOrigin: "https://Accounts.Example.com/",
          accountsUserId: "user123",
        },
        {
          recipientType: "ACCOUNTS_USER",
          recipientAccountsOrigin: "https://accounts.example.com",
          recipientAccountsUserId: "user123",
        },
      ],
      [
        { type: "PROVIDER_ACCOUNT", provider: "github", providerAccountId: "12345" },
        {
          recipientType: "PROVIDER_ACCOUNT",
          recipientProvider: "github",
          recipientProviderAccountId: "12345",
        },
      ],
      [
        { type: "PROVIDER_USERNAME", provider: "github", providerUsername: "Alice" },
        {
          recipientType: "PROVIDER_USERNAME",
          recipientProvider: "github",
          recipientProviderUsername: "Alice",
        },
      ],
    ])("URLとユーザー名は入力のまま、originは直列化して保存する（%o）", (input, columns) => {
      expect(recipientInputColumns(input)).toEqual(columns);
    });

    it.each<RecipientInput>([
      { type: "URL", profileUrls: ["https://GitHub.com/Alice", "https://github.com/alice"] },
      {
        type: "ACCOUNTS_USER",
        accountsOrigin: "https://accounts.example.com",
        accountsUserId: "user123",
      },
      { type: "PROVIDER_ACCOUNT", provider: "github", providerAccountId: "12345" },
      { type: "PROVIDER_USERNAME", provider: "github", providerUsername: "Alice" },
    ])("保存した列から、入力した宛先に戻す（%o）", (input) => {
      expect(
        recipientInputOfColumns({ ...EMPTY_RECIPIENT_COLUMNS, ...recipientInputColumns(input) }),
      ).toEqual(input);
    });

    it("宛先の種類がない行は、宛先をnullとする", () => {
      expect(recipientInputOfColumns(EMPTY_RECIPIENT_COLUMNS)).toBeNull();
    });
  });

  describe("Accountsへ送る識別子", () => {
    it("URL候補は入力の順に、入力した値のまま1件ずつ送る", () => {
      expect(
        accountsIdentifiersOf({
          type: "URL",
          profileUrls: ["https://GitHub.com/Alice", "https://example.org/about/"],
        }),
      ).toEqual([
        { type: "url", url: "https://GitHub.com/Alice" },
        { type: "url", url: "https://example.org/about/" },
      ]);
    });

    it.each<[RecipientInput, unknown]>([
      [
        {
          type: "ACCOUNTS_USER",
          accountsOrigin: "https://accounts.example.com",
          accountsUserId: "user123",
        },
        { type: "accounts_user", accountsUserId: "user123" },
      ],
      [
        { type: "PROVIDER_ACCOUNT", provider: "github", providerAccountId: "12345" },
        { type: "provider_account", provider: "github", accountId: "12345" },
      ],
      [
        { type: "PROVIDER_USERNAME", provider: "github", providerUsername: "Alice" },
        { type: "provider_username", provider: "github", username: "Alice" },
      ],
    ])("%o は1件の識別子 %o にする", (input, identifier) => {
      expect(accountsIdentifiersOf(input)).toEqual([identifier]);
    });
  });
});
