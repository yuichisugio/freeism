import { describe, expect, it } from "vite-plus/test";

import { identityAt } from "./attribution";
import { recipientKeyOf } from "./recipient-key";

const DESTINATION = recipientKeyOf({
  type: "PROVIDER_ACCOUNT",
  provider: "github",
  providerAccountId: "1",
});

/**
 * 計算の文脈での帰属を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#宛先と配分の重み
 */
describe("文脈での帰属", () => {
  it("文脈の時刻以前に受領した宛先は、受領した本人にする", () => {
    const target = { userId: "usr_b", recipientKey: DESTINATION, receivedAt: 100 };

    expect(identityAt(target, 100)).toBe("USER:usr_b");
    expect(identityAt(target, 101)).toBe("USER:usr_b");
  });

  it("文脈の時刻より後に受領した宛先は、保存した宛先のままにする", () => {
    expect(identityAt({ userId: "usr_b", recipientKey: DESTINATION, receivedAt: 100 }, 99)).toBe(
      DESTINATION,
    );
  });

  it("未受領の宛先は、保存した宛先にする", () => {
    expect(identityAt({ userId: null, recipientKey: DESTINATION, receivedAt: null }, 100)).toBe(
      DESTINATION,
    );
  });

  it("最初から本人の対象は、確定より前の文脈でも本人にする", () => {
    expect(identityAt({ userId: "usr_b", recipientKey: "USER:usr_b", receivedAt: 100 }, 50)).toBe(
      "USER:usr_b",
    );
  });
});
