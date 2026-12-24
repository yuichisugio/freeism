import { createHash } from "node:crypto";

import { createTestServer } from "@cloudflare/test-server";
import { bindings } from "cf/config";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { TEST_SECRETS } from "../support/test-secrets.ts";

const server = createTestServer({
  workers: [
    {
      projectDir: ".",
      envOverrides: Object.fromEntries(
        Object.entries(TEST_SECRETS).map(([name, value]) => [name, bindings.text(value)]),
      ),
    },
  ],
});

beforeAll(async () => {
  await server.listen();
});
afterAll(() => server.close());

describe("画面と静的ファイルの配信", () => {
  it.each([
    ["/terms", "利用規約"],
    ["/privacy", "プライバシーポリシー"],
    ["/help", "ヘルプ"],
    ["/docs", "ドキュメント"],
    ["/licenses", "OSSライセンス"],
  ])("%sは、本文を含むHTMLを返す", async (path, heading) => {
    const response = await server.fetch(path);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(`<h1>${heading}</h1>`);
  });

  it("静的ファイルのない画面のURLは、SPAの初期HTMLを返す", async () => {
    const [home, auction] = await Promise.all([server.fetch("/"), server.fetch("/auctions/abc")]);
    expect(auction.status).toBe(200);
    expect(await auction.text()).toBe(await home.text());
  });

  it("登録のないAPIは、画面ではなく404を返す", async () => {
    expect((await server.fetch("/api/v1/unknown")).status).toBe(404);
  });

  it("生成したAPIの文書を/openapi.jsonで返す", async () => {
    const response = await server.fetch("/openapi.json");

    expect(response.headers.get("Content-Type")).toContain("application/json");
    expect(await response.json()).toMatchObject({
      openapi: "3.2.0",
      paths: { "/api/v1/points-providers": { query: { operationId: "listPointsProviders" } } },
    });
  });
});

/** @see ../../../../docs/specification/v0.2.1/details/all.ja.md#セキュリティヘッダー */
describe("静的配信のセキュリティヘッダー", () => {
  it.each(["/", "/auctions/abc", "/terms", "/privacy", "/help", "/docs", "/licenses"])(
    "%sのインラインスクリプトは、すべてCSPのハッシュと一致する",
    async (path) => {
      const response = await server.fetch(path);
      const scripts = [
        ...(await response.text()).matchAll(/<script(?![^>]* src=)[^>]*>(.*?)<\/script>/gs),
      ];
      expect(scripts.length).toBeGreaterThan(0);
      const policy = response.headers.get("Content-Security-Policy");
      for (const [, script] of scripts) {
        expect(policy).toContain(
          `'sha256-${createHash("sha256").update(script!).digest("base64")}'`,
        );
      }
    },
  );

  it("CSPのハッシュを除き、画面とJavaScriptに、APIと同じセキュリティヘッダーを付ける", async () => {
    const page = await server.fetch("/");
    const scriptPath = /src="(\/assets\/[^"]+\.js)"/.exec(await page.text())![1]!;
    const [script, api] = await Promise.all([
      server.fetch(scriptPath),
      server.fetch("/api/v1/unknown"),
    ]);
    const expected = securityHeadersOf(api);
    expect(expected).toHaveProperty("strict-transport-security");
    expect(securityHeadersOf(page)).toEqual(expected);
    expect(securityHeadersOf(script)).toEqual(expected);
  });

  it("公開プロフィールの画面だけに、検索結果へ載せない指定を付ける", async () => {
    const [profile, auction] = await Promise.all([
      server.fetch("/users/abc"),
      server.fetch("/auctions/abc"),
    ]);
    expect(profile.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(auction.headers.has("X-Robots-Tag")).toBe(false);
  });
});

/** 応答ごとに変わるヘッダーとCSPのハッシュを除いた、セキュリティヘッダー。 */
function securityHeadersOf({ headers }: { headers: Iterable<[string, string]> }) {
  return Object.fromEntries(
    [...headers]
      .filter(([name]) =>
        /^(content-security|cross-origin|origin-agent|permissions|referrer|strict-|x-(?!request-id))/.test(
          name,
        ),
      )
      .map(([name, value]) => [name, value.replaceAll(/ 'sha256-[^']+'/g, "")]),
  );
}
