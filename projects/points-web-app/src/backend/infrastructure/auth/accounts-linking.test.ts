import type { GenericEndpointContext } from "better-auth";
import { describe, expect, it } from "vite-plus/test";

import { rejectAccountsSignIn } from "./accounts-linking";

/**
 * ログインと利用者の作成の判定では、D1を読まない。
 */
const UNUSED_CONTEXT = {} as GenericEndpointContext;

/**
 * Accountsの認証元でのログインと利用者の作成の拒否を確かめる。
 * Pointsの経路からは、Accountsの認証元のログインを始められず、Google・GitHubのstateはnonceを持たないため、この判定へ届かない。
 * 標準の処理がこの判定を呼ぶ場合に備えた拒否を、関数で確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 */
describe("Accountsの認証元でのログインの拒否", () => {
  it.each(["sign-in", "create-user"] as const)(
    "Accountsの認証元の%sは、ACCOUNTS_SIGN_IN_NOT_ALLOWEDで拒否する",
    async (action) => {
      const result = await rejectAccountsSignIn(
        {
          user: { id: "user-1" },
          source: { method: "oauth", action, oauth: { providerId: "accounts-a" } },
        },
        UNUSED_CONTEXT,
      );

      expect(result).toEqual({ error: "ACCOUNTS_SIGN_IN_NOT_ALLOWED" });
    },
  );

  it("Googleのログインは拒否しない", async () => {
    const result = await rejectAccountsSignIn(
      {
        user: { id: "user-1" },
        source: { method: "oauth", action: "sign-in", oauth: { providerId: "google" } },
      },
      UNUSED_CONTEXT,
    );

    expect(result).toBeUndefined();
  });
});
