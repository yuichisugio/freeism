import { describe, expect, it } from "vite-plus/test";

import { parseBetterAuthJson } from "./better-auth-json";

describe("parseBetterAuthJson", () => {
  it("Drizzleが戻したJSONの文字列を、もう一度JSONとして読む", () => {
    expect(parseBetterAuthJson<string[]>(JSON.stringify(["points:read", "openid"]))).toEqual([
      "points:read",
      "openid",
    ]);
    expect(parseBetterAuthJson<{ description: string | null }>('{"description":null}')).toEqual({
      description: null,
    });
  });

  it("NULLの列はnullのまま返す", () => {
    expect(parseBetterAuthJson<string[]>(null)).toBeNull();
  });
});
