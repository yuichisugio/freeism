import { describe, expect, it } from "vite-plus/test";

import type { AccountsIdentifier, AccountsResolution } from "./accounts-identity";
import type { RecipientInput } from "./recipient-input";
import {
  type RecipientIdentityEntry,
  type RecipientIdentityOutcome,
  resolveRecipientIdentities,
} from "./resolve-recipient-identities";

/**
 * 照合先の接続先。
 */
interface TestConnection {
  id: string;
  origin: string;
}

/**
 * 照合の要求1回の記録。
 */
interface ResolveCall {
  connectionId: string;
  identifiers: readonly AccountsIdentifier[];
}

const ACCOUNTS_A: TestConnection = { id: "acon_a", origin: "https://accounts-a.example.com" };
const ACCOUNTS_B: TestConnection = { id: "acon_b", origin: "https://accounts-b.example.com" };

/**
 * 接続先ごとに、識別子への回答を返す照合の置き換えを作る。
 * 決めていない識別子は`NO_MATCH`にする。
 */
function createResolvers(
  answer: (connectionId: string, identifier: AccountsIdentifier) => AccountsResolution | undefined,
) {
  const calls: ResolveCall[] = [];
  const openResolver = (connection: TestConnection) => ({
    resolve: async (identifiers: readonly AccountsIdentifier[]) => {
      calls.push({ connectionId: connection.id, identifiers });
      return identifiers.map(
        (identifier) => answer(connection.id, identifier) ?? { status: "NO_MATCH" as const },
      );
    },
  });
  return { calls, openResolver };
}

/**
 * 宛先の入力を、0から順に番号を付けた件にする。
 */
function entriesOf(recipients: readonly RecipientInput[]): RecipientIdentityEntry[] {
  return recipients.map((recipient, index) => ({ index, recipient }));
}

/**
 * URL候補の宛先を作る。
 */
function urls(...profileUrls: string[]): RecipientInput {
  return { type: "URL", profileUrls };
}

/**
 * 互いに異なるURLを、指定した数だけ作る。
 */
function distinctUrls(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => `https://example.org/${prefix}/${index}`);
}

/**
 * URLの識別子が指定したURLかを判定する。
 */
function isUrl(identifier: AccountsIdentifier, url: string): boolean {
  return identifier.type === "url" && identifier.url === url;
}

/**
 * 仕様の「問い合わせのまとめ方と件数」の例と照合の確認例を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 */
describe("宛先の照合", () => {
  // --------------------------------------------------
  // 問い合わせのまとめ方と件数
  // --------------------------------------------------

  describe("同じ接続先へ照合する識別子を、重複を除いて1,000件ずつまとめる", () => {
    it.each<[string, () => RecipientInput[], number[]]>([
      [
        "1行に5URL、別の995行に各1URL、すべて異なるURL",
        () => [
          urls(...distinctUrls("first", 5)),
          ...distinctUrls("rest", 995).map((url) => urls(url)),
        ],
        [1_000],
      ],
      [
        "201行に各5URL、すべて異なるURL",
        () => Array.from({ length: 201 }, (_, row) => urls(...distinctUrls(`row${row}`, 5))),
        [1_000, 5],
      ],
      [
        "1,000行に各5URL、すべて異なるURL",
        () => Array.from({ length: 1_000 }, (_, row) => urls(...distinctUrls(`row${row}`, 5))),
        [1_000, 1_000, 1_000, 1_000, 1_000],
      ],
      [
        "1,000行すべてに、同じ5個のURL",
        () => Array.from({ length: 1_000 }, () => urls(...distinctUrls("same", 5))),
        [5],
      ],
      [
        "1,000行すべてに、同じoriginとAccountsユーザーID",
        () =>
          Array.from({ length: 1_000 }, () => ({
            type: "ACCOUNTS_USER" as const,
            accountsOrigin: ACCOUNTS_A.origin,
            accountsUserId: "user123",
          })),
        [1],
      ],
      [
        "1,000行すべてに、同じProviderと固有ID",
        () =>
          Array.from({ length: 1_000 }, () => ({
            type: "PROVIDER_ACCOUNT" as const,
            provider: "github" as const,
            providerAccountId: "12345",
          })),
        [1],
      ],
    ])("%s", async (_, recipients, requestSizes) => {
      const { calls, openResolver } = createResolvers(() => undefined);

      const resolution = await resolveRecipientIdentities(
        entriesOf(recipients()),
        [ACCOUNTS_A],
        openResolver,
      );

      expect(resolution.status).toBe("RESOLVED");
      expect(calls.map(({ identifiers }) => identifiers.length)).toEqual(requestSizes);
    });
  });

  it("同じ種類・Provider・入力値は1回だけ照合し、その結果を指定したすべての行へ戻す", async () => {
    const { calls, openResolver } = createResolvers((_, identifier) =>
      isUrl(identifier, "https://github.com/alice")
        ? { status: "MATCHED", accountsUserId: "user-alice" }
        : undefined,
    );

    const resolution = await resolveRecipientIdentities(
      entriesOf([
        urls("https://github.com/alice"),
        urls("https://github.com/bob", "https://github.com/alice"),
        urls("https://GitHub.com/alice"),
      ]),
      [ACCOUNTS_A],
      openResolver,
    );

    expect(calls).toEqual([
      {
        connectionId: ACCOUNTS_A.id,
        identifiers: [
          { type: "url", url: "https://github.com/alice" },
          { type: "url", url: "https://github.com/bob" },
          { type: "url", url: "https://GitHub.com/alice" },
        ],
      },
    ]);
    const matched: RecipientIdentityOutcome = {
      status: "MATCHED",
      connectionId: ACCOUNTS_A.id,
      accountsOrigin: ACCOUNTS_A.origin,
      accountsUserId: "user-alice",
    };
    expect(resolution).toEqual({
      status: "RESOLVED",
      outcomes: new Map<number, RecipientIdentityOutcome>([
        [0, matched],
        [1, matched],
        [2, { status: "NO_MATCH" }],
      ]),
    });
  });

  it("一つの行の候補が要求をまたいでも、回答を元の行・候補へ戻す", async () => {
    const lastRow = urls(...distinctUrls("last", 5));
    const { calls, openResolver } = createResolvers((_, identifier) =>
      isUrl(identifier, "https://example.org/last/3")
        ? { status: "MATCHED", accountsUserId: "user-last" }
        : undefined,
    );

    const resolution = await resolveRecipientIdentities(
      entriesOf([...distinctUrls("rest", 998).map((url) => urls(url)), lastRow]),
      [ACCOUNTS_A],
      openResolver,
    );

    expect(calls.map(({ identifiers }) => identifiers.length)).toEqual([1_000, 3]);
    expect(resolution.status === "RESOLVED" && resolution.outcomes.get(998)).toEqual({
      status: "MATCHED",
      connectionId: ACCOUNTS_A.id,
      accountsOrigin: ACCOUNTS_A.origin,
      accountsUserId: "user-last",
    });
    expect(resolution.status === "RESOLVED" && resolution.outcomes.get(0)).toEqual({
      status: "NO_MATCH",
    });
  });

  it("同じ接続先で複数の候補が見つかれば、要求の順ではなく候補の入力順で最初の一人を選ぶ", async () => {
    const { openResolver } = createResolvers((_, identifier) => {
      if (isUrl(identifier, "https://github.com/alice")) {
        return { status: "MATCHED", accountsUserId: "user-alice" };
      }
      if (isUrl(identifier, "https://gitlab.com/alice")) {
        return { status: "MATCHED", accountsUserId: "user-gitlab" };
      }
      return undefined;
    });

    const resolution = await resolveRecipientIdentities(
      entriesOf([
        urls("https://github.com/alice"),
        urls("https://gitlab.com/alice", "https://github.com/alice"),
      ]),
      [ACCOUNTS_A],
      openResolver,
    );

    expect(resolution.status === "RESOLVED" && resolution.outcomes.get(1)).toMatchObject({
      accountsUserId: "user-gitlab",
    });
  });

  // --------------------------------------------------
  // 照合先の順番
  // --------------------------------------------------

  it("URL・Provider指定は、見つからなかった行だけを次の有効な接続先へ問い合わせる", async () => {
    const { calls, openResolver } = createResolvers((connectionId, identifier) => {
      if (connectionId === ACCOUNTS_A.id && isUrl(identifier, "https://github.com/alice")) {
        return { status: "MATCHED", accountsUserId: "a-alice" };
      }
      if (connectionId === ACCOUNTS_B.id && identifier.type === "provider_username") {
        return { status: "MATCHED", accountsUserId: "b-carol" };
      }
      return undefined;
    });

    const resolution = await resolveRecipientIdentities(
      entriesOf([
        urls("https://github.com/alice"),
        urls("https://github.com/bob"),
        { type: "PROVIDER_USERNAME", provider: "github", providerUsername: "Carol" },
      ]),
      [ACCOUNTS_A, ACCOUNTS_B],
      openResolver,
    );

    expect(calls).toEqual([
      {
        connectionId: ACCOUNTS_A.id,
        identifiers: [
          { type: "url", url: "https://github.com/alice" },
          { type: "url", url: "https://github.com/bob" },
          { type: "provider_username", provider: "github", username: "Carol" },
        ],
      },
      {
        connectionId: ACCOUNTS_B.id,
        identifiers: [
          { type: "url", url: "https://github.com/bob" },
          { type: "provider_username", provider: "github", username: "Carol" },
        ],
      },
    ]);
    expect(resolution).toEqual({
      status: "RESOLVED",
      outcomes: new Map<number, RecipientIdentityOutcome>([
        [
          0,
          {
            status: "MATCHED",
            connectionId: ACCOUNTS_A.id,
            accountsOrigin: ACCOUNTS_A.origin,
            accountsUserId: "a-alice",
          },
        ],
        [1, { status: "NO_MATCH" }],
        [
          2,
          {
            status: "MATCHED",
            connectionId: ACCOUNTS_B.id,
            accountsOrigin: ACCOUNTS_B.origin,
            accountsUserId: "b-carol",
          },
        ],
      ]),
    });
  });

  it("すべての行が見つかれば、後の接続先へは問い合わせない", async () => {
    const { calls, openResolver } = createResolvers(() => ({
      status: "MATCHED",
      accountsUserId: "user-alice",
    }));

    await resolveRecipientIdentities(
      entriesOf([urls("https://github.com/alice")]),
      [ACCOUNTS_A, ACCOUNTS_B],
      openResolver,
    );

    expect(calls.map(({ connectionId }) => connectionId)).toEqual([ACCOUNTS_A.id]);
  });

  it("AccountsユーザーIDは、指定originの接続先だけで照合し、同じIDでもoriginが異なれば別の宛先にする", async () => {
    const { calls, openResolver } = createResolvers(() => ({
      status: "MATCHED",
      accountsUserId: "user123",
    }));

    const resolution = await resolveRecipientIdentities(
      entriesOf([
        {
          type: "ACCOUNTS_USER",
          accountsOrigin: "https://Accounts-B.example.com/",
          accountsUserId: "user123",
        },
        { type: "ACCOUNTS_USER", accountsOrigin: ACCOUNTS_A.origin, accountsUserId: "user123" },
      ]),
      [ACCOUNTS_A, ACCOUNTS_B],
      openResolver,
    );

    expect(calls).toEqual([
      {
        connectionId: ACCOUNTS_A.id,
        identifiers: [{ type: "accounts_user", accountsUserId: "user123" }],
      },
      {
        connectionId: ACCOUNTS_B.id,
        identifiers: [{ type: "accounts_user", accountsUserId: "user123" }],
      },
    ]);
    expect(resolution).toEqual({
      status: "RESOLVED",
      outcomes: new Map<number, RecipientIdentityOutcome>([
        [
          0,
          {
            status: "MATCHED",
            connectionId: ACCOUNTS_B.id,
            accountsOrigin: ACCOUNTS_B.origin,
            accountsUserId: "user123",
          },
        ],
        [
          1,
          {
            status: "MATCHED",
            connectionId: ACCOUNTS_A.id,
            accountsOrigin: ACCOUNTS_A.origin,
            accountsUserId: "user123",
          },
        ],
      ]),
    });
  });

  it("AccountsユーザーIDが指定originで見つからなければ、他の接続先へは問い合わせない", async () => {
    const { calls, openResolver } = createResolvers(() => undefined);

    const resolution = await resolveRecipientIdentities(
      entriesOf([
        { type: "ACCOUNTS_USER", accountsOrigin: ACCOUNTS_A.origin, accountsUserId: "user123" },
      ]),
      [ACCOUNTS_A, ACCOUNTS_B],
      openResolver,
    );

    expect(calls.map(({ connectionId }) => connectionId)).toEqual([ACCOUNTS_A.id]);
    expect(resolution).toEqual({
      status: "RESOLVED",
      outcomes: new Map<number, RecipientIdentityOutcome>([[0, { status: "NO_MATCH" }]]),
    });
  });

  it("Providerの固有IDとユーザー名は、それぞれの種類で照合する", async () => {
    const { calls, openResolver } = createResolvers(() => undefined);

    await resolveRecipientIdentities(
      entriesOf([
        { type: "PROVIDER_ACCOUNT", provider: "github", providerAccountId: "12345" },
        { type: "PROVIDER_USERNAME", provider: "github", providerUsername: "alice" },
      ]),
      [ACCOUNTS_A],
      openResolver,
    );

    expect(calls[0]?.identifiers).toEqual([
      { type: "provider_account", provider: "github", accountId: "12345" },
      { type: "provider_username", provider: "github", username: "alice" },
    ]);
  });

  // --------------------------------------------------
  // 照合できない場合
  // --------------------------------------------------

  it("受付できない入力の回答は、その識別子を指定したすべての行・候補へ戻す", async () => {
    const { openResolver } = createResolvers((_, identifier) =>
      isUrl(identifier, "https://bad.example.org/") || identifier.type === "provider_account"
        ? { status: "INVALID_INPUT" }
        : undefined,
    );

    const resolution = await resolveRecipientIdentities(
      entriesOf([
        urls("https://github.com/alice", "https://bad.example.org/"),
        { type: "PROVIDER_ACCOUNT", provider: "github", providerAccountId: "12345" },
        urls("https://bad.example.org/"),
      ]),
      [ACCOUNTS_A, ACCOUNTS_B],
      openResolver,
    );

    expect(resolution).toEqual({
      status: "INVALID_INPUT",
      fields: [
        { entryIndex: 0, field: "profileUrls.1" },
        { entryIndex: 1, field: "providerAccountId" },
        { entryIndex: 2, field: "profileUrls.0" },
      ],
    });
  });

  it("指定originの接続先が有効でなければ、問い合わせずに止める", async () => {
    const { calls, openResolver } = createResolvers(() => undefined);

    const resolution = await resolveRecipientIdentities(
      entriesOf([
        urls("https://github.com/alice"),
        { type: "ACCOUNTS_USER", accountsOrigin: ACCOUNTS_B.origin, accountsUserId: "user123" },
      ]),
      [ACCOUNTS_A],
      openResolver,
    );

    expect(resolution).toEqual({ status: "CONNECTION_NOT_ACTIVE", entryIndexes: [1] });
    expect(calls).toEqual([]);
  });

  it("有効な接続先が一つもなければ、URL・Provider指定も問い合わせずに止める", async () => {
    const { calls, openResolver } = createResolvers(() => undefined);

    const resolution = await resolveRecipientIdentities(
      entriesOf([
        urls("https://github.com/alice"),
        { type: "PROVIDER_ACCOUNT", provider: "github", providerAccountId: "12345" },
      ]),
      [],
      openResolver,
    );

    expect(resolution).toEqual({ status: "CONNECTION_NOT_ACTIVE", entryIndexes: [0, 1] });
    expect(calls).toEqual([]);
  });

  it("照合が失敗したら、その例外をそのまま投げる", async () => {
    const failure = new Error("unavailable");

    await expect(
      resolveRecipientIdentities(
        entriesOf([urls("https://github.com/alice")]),
        [ACCOUNTS_A],
        () => ({
          resolve: () => Promise.reject(failure),
        }),
      ),
    ).rejects.toBe(failure);
  });
});
