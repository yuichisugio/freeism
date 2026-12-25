import { describe, expect, it } from "vite-plus/test";

import { connectionIdOf, providerIdOf, redirectUriOf } from "./accounts-connection";

/**
 * 接続先Accountsの、認証元のIDと連携完了URLを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 */
describe("接続先Accounts", () => {
  it("認証元のIDは`accounts-{接続先ID}`にする", () => {
    expect(providerIdOf("acon_1")).toBe("accounts-acon_1");
    expect(connectionIdOf("accounts-acon_1")).toBe("acon_1");
  });

  it("連携完了URLは、Pointsのoriginの`/api/auth/callback/accounts-{接続先ID}`にする", () => {
    expect(redirectUriOf("http://localhost:3000", "acon_1")).toBe(
      "http://localhost:3000/api/auth/callback/accounts-acon_1",
    );
  });
});
