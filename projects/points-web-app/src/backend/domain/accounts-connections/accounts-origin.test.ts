import { describe, expect, it } from "vite-plus/test";

import { parseAccountsOrigin } from "./accounts-origin";

/**
 * 接続先Accountsのoriginの受付条件と、比べるときのURL Standardの直列化を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 */
describe("接続先Accountsのorigin", () => {
  it.each([
    ["https://accounts.example.com", "https://accounts.example.com"],
    ["https://accounts.example.com/", "https://accounts.example.com"],
    ["HTTPS://Accounts.Example.COM", "https://accounts.example.com"],
    ["https://accounts.example.com:443", "https://accounts.example.com"],
    ["https://accounts.example.com:8443", "https://accounts.example.com:8443"],
  ])("%s を %s として受け付ける", (input, origin) => {
    expect(parseAccountsOrigin(input, { allowLoopbackHttp: false })).toBe(origin);
  });

  it.each([
    ["path", "https://accounts.example.com/settings"],
    ["query", "https://accounts.example.com?user=123"],
    ["空のquery", "https://accounts.example.com/?"],
    ["fragment", "https://accounts.example.com/#top"],
    ["userinfo", "https://user@accounts.example.com"],
    ["HTTP", "http://accounts.example.com"],
    ["URLでない値", "accounts.example.com"],
  ])("%sを含む値は受け付けない", (_, input) => {
    expect(parseAccountsOrigin(input, { allowLoopbackHttp: true })).toBeNull();
  });

  it.each([
    ["http://localhost:5173", "http://localhost:5173"],
    ["http://127.0.0.1:8787", "http://127.0.0.1:8787"],
    ["http://[::1]:8787", "http://[::1]:8787"],
  ])("ローカルではloopbackのHTTP %s を受け付ける", (input, origin) => {
    expect(parseAccountsOrigin(input, { allowLoopbackHttp: true })).toBe(origin);
    expect(parseAccountsOrigin(input, { allowLoopbackHttp: false })).toBeNull();
  });
});
