import { describe, expect, it } from "vite-plus/test";

import { hashCanonicalJson, sha256Hex } from "./canonical-json-hash";

/**
 * 要求内容と確認項目の照合に使う、正規化したJSONのSHA-256を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
describe("hashCanonicalJson", () => {
  it("キーを並べ替えたJSONのSHA-256を、16進数64文字で返す", async () => {
    // `{"a":1,"b":[2,3]}`のSHA-256を、実装とは別に`shasum -a 256`で求めた値。
    await expect(hashCanonicalJson({ b: [2, 3], a: 1 })).resolves.toBe(
      "efbd0040190fb0871831e606c581f8a66db79d8e2bb836745a70051306956070",
    );
  });

  it("入れ子のオブジェクトでも、キーの順だけが違えば同じ値にする", async () => {
    const first = await hashCanonicalJson({ target: { amount: "1.25", userId: "u1" }, memo: "" });
    const second = await hashCanonicalJson({ memo: "", target: { userId: "u1", amount: "1.25" } });

    expect(first).toBe(second);
  });

  it.each([
    [{ amount: "1.25" }, { amount: "1.26" }],
    [{ entries: ["a", "b"] }, { entries: ["b", "a"] }],
  ])("値や配列の順が違えば、別の値にする", async (first, second) => {
    expect(await hashCanonicalJson(first)).not.toBe(await hashCanonicalJson(second));
  });
});

describe("sha256Hex", () => {
  it("バイト列のSHA-256を、16進数64文字で返す", async () => {
    // `abc`のSHA-256を、実装とは別に`shasum -a 256`で求めた値。
    await expect(sha256Hex(new TextEncoder().encode("abc"))).resolves.toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
