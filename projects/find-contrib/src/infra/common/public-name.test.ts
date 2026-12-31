/** @see ./public-name.ts */
import { describe, expect, it } from "vite-plus/test";

import { publicName } from "./public-name.ts";

describe("publicName", () => {
  it("メールアドレスの入った表示名を空にし、ほかはそのまま返す", () => {
    expect(publicName("someone@example.com")).toBe("");
    expect(publicName("Someone <someone@example.com>")).toBe("");
    expect(publicName("@someone")).toBe("@someone");
    expect(publicName("山田 太郎")).toBe("山田 太郎");
  });
});
