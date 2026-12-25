import { expect, it } from "vite-plus/test";

import { renderStaticHeaders } from "./static-headers.ts";

it("全HTMLのインラインスクリプトのハッシュを重複なくCSPへ入れ、共通のヘッダーと、公開プロフィールのnoindexを出力する", async () => {
  const index = `<html><script>alert("a")</script><script type="module" src="/assets/index.js"></script></html>`;
  const terms = `<html><script>alert("a")</script><script data-id="b">\nalert("b")\n</script></html>`;

  expect(await renderStaticHeaders([index, terms], "markets.example")).toBe(`/*
  content-security-policy: default-src 'none'; script-src 'self' 'sha256-SKV/HgGYXzsfYpUSTmvujMt5ZntUpsb//PekhjFQoL0=' 'sha256-jJBSJfMNZ6poDn4iJ5mMEJiJvx/2h0aXZTs/7SEUivg='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' wss://markets.example; form-action 'self'; base-uri 'none'; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; manifest-src 'self'; worker-src 'none'; upgrade-insecure-requests
  cross-origin-opener-policy: same-origin
  cross-origin-resource-policy: same-origin
  origin-agent-cluster: ?1
  permissions-policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  referrer-policy: no-referrer
  strict-transport-security: max-age=15552000; includeSubDomains
  x-content-type-options: nosniff
  x-dns-prefetch-control: off
  x-download-options: noopen
  x-frame-options: SAMEORIGIN
  x-permitted-cross-domain-policies: none
  x-xss-protection: 0
/users/*
  X-Robots-Tag: noindex
`);
});

it("HTMLが1件もなければ失敗する", async () => {
  await expect(renderStaticHeaders([], "markets.example")).rejects.toThrow("HTML");
});
