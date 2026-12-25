import { describe, expect, it } from "vite-plus/test";

import {
  compareRecipientKeys,
  parseRecipientKey,
  type Recipient,
  recipientColumnsOf,
  recipientKeyOf,
} from "./recipient-key";

/**
 * 受取先キーの作成・解析と、端数配分の同順位で使う並び順を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#合算単位と端数
 */
describe("受取先キー", () => {
  it.each<[Recipient, string]>([
    [{ type: "USER", userId: "usr_1" }, "USER:usr_1"],
    [
      { type: "ACCOUNTS_USER", accountsOrigin: "https://accounts.example", accountsUserId: "u1" },
      'ACCOUNTS_USER:["https://accounts.example","u1"]',
    ],
    [
      { type: "PROVIDER_ACCOUNT", provider: "github", providerAccountId: "12345" },
      'PROVIDER_ACCOUNT:["github","12345"]',
    ],
    [
      { type: "PROVIDER_USERNAME", provider: "github", providerUsername: "alice" },
      'PROVIDER_USERNAME:["github","alice"]',
    ],
  ])("%o のキーは %s になる", (recipient, key) => {
    expect(recipientKeyOf(recipient)).toBe(key);
    expect(parseRecipientKey(key)).toEqual(recipient);
  });

  it("URL候補は、渡した順によらず昇順に並べた組をキーにする", () => {
    const key = recipientKeyOf({
      type: "URL",
      profileUrls: ["https://github.com/bob", "https://github.com/alice", "https://github.com/bob"],
    });

    expect(key).toBe('URL:["https://github.com/alice","https://github.com/bob"]');
    expect(
      recipientKeyOf({
        type: "URL",
        profileUrls: ["https://github.com/alice", "https://github.com/bob"],
      }),
    ).toBe(key);
    expect(parseRecipientKey(key)).toEqual({
      type: "URL",
      profileUrls: ["https://github.com/alice", "https://github.com/bob"],
    });
  });

  it("種類は、Points本人・Accountsユーザー・URL候補・Provider固有ID・Providerユーザー名の順に並べる", () => {
    const keys = [
      'PROVIDER_USERNAME:["a","a"]',
      'PROVIDER_ACCOUNT:["a","a"]',
      'URL:["https://a.example"]',
      'ACCOUNTS_USER:["https://a.example","a"]',
      "USER:usr_z",
    ];

    expect(keys.toSorted(compareRecipientKeys)).toEqual(keys.toReversed());
  });

  it("同じ種類では、識別子を要素ごとに昇順で比べ、前方が同じなら短い組を先にする", () => {
    const keys = [
      'URL:["https://a.example/x","https://b.example"]',
      'URL:["https://a.example/x"]',
      'URL:["https://a.example/!"]',
      'URL:["https://a.example/"]',
      'URL:["https://a.example/x","https://a.example/y"]',
    ];

    expect(keys.toSorted(compareRecipientKeys)).toEqual([
      'URL:["https://a.example/"]',
      'URL:["https://a.example/!"]',
      'URL:["https://a.example/x"]',
      'URL:["https://a.example/x","https://a.example/y"]',
      'URL:["https://a.example/x","https://b.example"]',
    ]);
  });

  it("Points本人は、ユーザーIDの昇順に並べる", () => {
    expect(["USER:usr_c", "USER:usr_a", "USER:usr_b"].toSorted(compareRecipientKeys)).toEqual([
      "USER:usr_a",
      "USER:usr_b",
      "USER:usr_c",
    ]);
  });

  it("同じキーは同順位とする", () => {
    expect(compareRecipientKeys('URL:["https://a.example"]', 'URL:["https://a.example"]')).toBe(0);
  });
});

/**
 * 受取先キーから、ポイント増減履歴の本人または宛先の列を作ることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配結果と計算記録の保存
 */
describe("受取先の行の列", () => {
  const RECEIVED_AT = Date.UTC(2026, 8, 1);

  it.each<[string, Record<string, unknown>]>([
    ["USER:usr_1", { userId: "usr_1", receivedAt: RECEIVED_AT }],
    [
      'URL:["https://a.example","https://b.example"]',
      { recipientType: "URL", recipientProfileUrls: ["https://a.example", "https://b.example"] },
    ],
    [
      'ACCOUNTS_USER:["https://accounts.example","u1"]',
      {
        recipientType: "ACCOUNTS_USER",
        recipientAccountsOrigin: "https://accounts.example",
        recipientAccountsUserId: "u1",
      },
    ],
    [
      'PROVIDER_ACCOUNT:["github","12345"]',
      {
        recipientType: "PROVIDER_ACCOUNT",
        recipientProvider: "github",
        recipientProviderAccountId: "12345",
      },
    ],
    [
      'PROVIDER_USERNAME:["github","alice"]',
      {
        recipientType: "PROVIDER_USERNAME",
        recipientProvider: "github",
        recipientProviderUsername: "alice",
      },
    ],
  ])("%s は、本人なら受領済み、宛先なら宛先の種類と識別情報の列にする", (key, columns) => {
    expect(recipientColumnsOf(key, RECEIVED_AT)).toEqual(columns);
  });
});
