import { describe, expect, it } from "vite-plus/test";

import { normalizeProfileUrl } from "./profile-url";

/**
 * 宛先のURL候補を、Accountsと同じ規則で正規化することを確かめる。
 * 入力例と結果は、Accountsの`normalize-url.test.ts`と同じ値を使う。
 * @see ../../../../../accounts-web-app/src/backend/domain/verification/normalize-url.test.ts
 * @see ../../../../../accounts-web-app/docs/specification/v0.1/verify-url.ja.md#url正規化
 */
describe("URL候補の正規化", () => {
  // --------------------------------------------------
  // 同値に揃える表記
  // --------------------------------------------------

  it.each([
    [
      "schemeとhostを小文字化し、pathの大文字小文字は保持する",
      "HTTPS://GitHub.COM/Alice",
      "https://github.com/Alice",
    ],
    [
      "国際化ドメインをPunycodeにする",
      "https://例え.jp/ユーザー",
      "https://xn--r8jz45g.jp/%E3%83%A6%E3%83%BC%E3%82%B6%E3%83%BC",
    ],
    ["既定のportを除去する", "https://example.com:443/about", "https://example.com/about"],
    ["fragmentを除去する", "https://example.com/about#section", "https://example.com/about"],
    ["空のfragmentを除去する", "https://example.com/about#", "https://example.com/about"],
    ["空のpathを`/`にする", "https://example.com", "https://example.com/"],
    [
      "非予約文字を表す`%XX`を復号する",
      "https://example.com/%7Ealice/%41%2d%5F",
      "https://example.com/~alice/A-_",
    ],
    [
      "残る`%xx`の16進を大文字にする",
      "https://example.com/a%2fb?q=a%3db",
      "https://example.com/a%2Fb?q=a%3Db",
    ],
    [
      "queryの順序と予約文字の符号化を保持する",
      "https://example.com/?b=2&a=1&c=%26",
      "https://example.com/?b=2&a=1&c=%26",
    ],
    ["dot segmentを解決する", "https://example.com/a/../b", "https://example.com/b"],
  ])("%s", (_, input, expected) => {
    expect(normalizeProfileUrl(input)).toBe(expected);
  });

  it("正規化した結果を再度正規化しても変わらない", () => {
    const first = normalizeProfileUrl("HTTPS://Example.COM:443/%7euser/%2f?q=%3d#top");

    expect(first).not.toBeNull();
    expect(normalizeProfileUrl(first ?? "")).toBe(first);
  });

  // --------------------------------------------------
  // 別のURLとして区別する表記
  // --------------------------------------------------

  it.each([
    ["末尾slash", "https://example.com/about", "https://example.com/about/"],
    ["path", "https://example.com/", "https://example.com/about"],
    ["query", "https://example.com/", "https://example.com/?a=1"],
    ["subdomain", "https://example.com/", "https://www.example.com/"],
    ["予約文字の符号化", "https://example.com/a/b", "https://example.com/a%2Fb"],
  ])("%sが異なるURLを区別する", (_, left, right) => {
    expect(normalizeProfileUrl(left)).not.toBe(normalizeProfileUrl(right));
  });

  // --------------------------------------------------
  // 受け付けないURL
  // --------------------------------------------------

  it.each([
    ["URLとして解析できない", "github.com/alice"],
    ["HTTP", "http://example.com/"],
    ["HTTPS以外のscheme", "ftp://example.com/"],
    ["末尾ドットを含むhost", "https://github.com./alice"],
    ["443以外のport", "https://example.com:8443/"],
    ["userinfo", "https://user:secret@example.com/"],
    ["passwordの無いuserinfo", "https://user@example.com/"],
    ["IPv4 literal", "https://127.0.0.1/"],
    ["省略表記のIPv4 literal", "https://127.1/"],
    ["16進表記のIPv4 literal", "https://0xa9fea9fe/"],
    ["IPv6 literal", "https://[::1]/"],
    ["localhost", "https://localhost/"],
    ["localhostのsubdomain", "https://app.localhost/"],
    ["単一ラベルのhost", "https://intranet/"],
    ["Cloud metadataのhost", "https://metadata.google.internal/"],
    [".local", "https://printer.local/"],
    [".localdomain", "https://host.localdomain/"],
    [".home.arpa", "https://router.home.arpa/"],
    [".arpa", "https://1.0.0.127.in-addr.arpa/"],
    [".test", "https://accounts.test/"],
    [".example", "https://site.example/"],
    [".invalid", "https://site.invalid/"],
    [".onion", "https://hidden.onion/"],
  ])("%sを受け付けない", (_, input) => {
    expect(normalizeProfileUrl(input)).toBeNull();
  });

  it("正規化後の2,048 bytesまで受け付け、超えると受け付けない", () => {
    const origin = "https://example.com/";
    const longest = origin + "a".repeat(2048 - origin.length);

    expect(normalizeProfileUrl(longest)).toBe(longest);
    expect(normalizeProfileUrl(`${longest}a`)).toBeNull();
  });
});
