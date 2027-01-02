/** @see ./suffixes.ts */
import { describe, expect, it } from "vite-plus/test";

import { parseSuffixes, registrableDomain } from "./suffixes.ts";

const rules = parseSuffixes(`// ===BEGIN ICANN DOMAINS===
com
jp
co.jp
ne.jp
*.ck
!www.ck
みんな
// ===BEGIN PRIVATE DOMAINS===
github.io
`);

describe("registrableDomain", () => {
  it.each([
    ["example.com", "example.com"],
    ["www.shop.example.com", "example.com"],
    ["www.example.co.jp", "example.co.jp"],
    ["alice.github.io", "alice.github.io"],
    // 「*」は、その位置のどの名前もサフィックスにする。
    ["a.b.example.ck", "b.example.ck"],
    // 「!」は、「*」の例外にする。
    ["a.www.ck", "www.ck"],
    // 日本語のサフィックスは、Punycodeのホストと一致する。
    ["www.example.xn--q9jyb4c", "example.xn--q9jyb4c"],
    // 一覧にないサフィックスは、最後の1つをサフィックスとみなす。
    ["www.example.unknown", "example.unknown"],
  ])("%sは、%sにまとめる", (host, domain) => {
    expect(registrableDomain(host, rules)).toBe(domain);
  });

  it.each(["com", "co.jp", "github.io", "example.ck", "localhost"])(
    "%sは、サフィックスそのものなのでnullを返す",
    (host) => {
      expect(registrableDomain(host, rules)).toBeNull();
    },
  );
});
