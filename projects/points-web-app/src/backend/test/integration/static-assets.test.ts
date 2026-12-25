import { createHash } from "node:crypto";

import { createTestServer } from "@cloudflare/test-server";
import { bindings } from "cf/config";
import { Window } from "happy-dom";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { TEST_SECRETS } from "../support/test-secrets";

/**
 * `vp build`の出力を、`@cloudflare/test-server`の`createTestServer()`で起動する。
 */
const server = createTestServer({
  remoteBindings: false,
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

afterAll(async () => {
  await server.close();
});

/**
 * 静的生成するページのURLと、描画される見出し。
 * 見出しは生成時の言語（日本語）で、本文を含むHTMLであることを確かめるために使う。
 */
const STATIC_PAGES = [
  { path: "/terms", heading: "利用規約" },
  { path: "/privacy", heading: "プライバシーポリシー" },
  { path: "/docs/", heading: "ドキュメント" },
  { path: "/docs/concept", heading: "無料主義とPoints" },
  { path: "/docs/usage", heading: "使い方" },
  { path: "/docs/api", heading: "API" },
  { path: "/licenses", heading: "OSSライセンス" },
];

/**
 * ビルドした静的配信のHTMLと`_headers`、Workerの応答のセキュリティヘッダーを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#セキュリティヘッダー
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#画面静的ファイルビルド
 */
describe("静的配信のHTMLとセキュリティヘッダー", () => {
  it.each(["/", ...STATIC_PAGES.map(({ path }) => path)])(
    "%sのインラインスクリプトのSHA-256を、すべてCSPで許可する",
    async (path) => {
      const response = await server.fetch(path);

      expect(response.status).toBe(200);
      const hashes = inlineScriptHashesOf(parseHtml(await response.text()));
      expect(hashes.length).toBeGreaterThan(0);
      const contentSecurityPolicy = response.headers.get("content-security-policy") ?? "";
      for (const hash of hashes) expect(contentSecurityPolicy).toContain(`'sha256-${hash}'`);
    },
  );

  it.each(STATIC_PAGES)(
    "$pathを本文と日英のnoscriptの案内を含めて静的生成する",
    async ({ path, heading }) => {
      const response = await server.fetch(path);

      expect(response.status).toBe(200);
      const document = parseHtml(await response.text());
      expect(document.querySelector("h1")?.textContent).toBe(heading);
      expect(document.querySelector("noscript")?.textContent).toMatch(
        /JavaScriptが必要です.*JavaScript is required/s,
      );
    },
  );

  it("文書の本文を、言語に共通の見出しのidを付けて静的生成する", async () => {
    const document = parseHtml(await (await server.fetch("/terms")).text());

    expect(document.querySelector("main h2")?.id).toBe("section-1");
  });

  it("OSSライセンスの画面に、CSSだけで取り込む依存を含む一覧と原文を静的生成する", async () => {
    const document = parseHtml(await (await server.fetch("/licenses")).text());

    const headings = [...document.querySelectorAll("main li h3")].map(
      (heading) => heading.textContent ?? "",
    );
    for (const name of ["@heroui/styles", "tailwindcss", "tw-animate-css", "react"]) {
      expect(
        headings.some((heading) => heading.startsWith(`${name} `)),
        name,
      ).toBe(true);
    }
    expect(document.querySelector("main li details pre")?.textContent).toBeTruthy();
  });

  it("OpenAPIの文書を/openapi.jsonで配信し、/docs/apiにその全操作の一覧を静的生成する", async () => {
    const response = await server.fetch("/openapi.json");

    expect(response.status).toBe(200);
    const openApi = (await response.json()) as { openapi: string; paths: Record<string, object> };
    expect(openApi.openapi).toBe("3.2.0");
    const operationCount = Object.values(openApi.paths).flatMap(Object.keys).length;
    const document = parseHtml(await (await server.fetch("/docs/api")).text());
    expect(document.querySelectorAll("main ul[aria-label='操作の一覧'] > li")).toHaveLength(
      operationCount,
    );
  });

  it.each(["/no-such-page", "/assets/no-such-chunk.js"])(
    "存在しない%sには、SPAの初期HTMLを200で返す",
    async (path) => {
      const response = await server.fetch(path);
      const spaResponse = await server.fetch("/");

      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toBe(await spaResponse.text());
      const document = parseHtml(html);
      expect(document.querySelector("h1")).toBeNull();
      expect(document.querySelector("noscript")?.textContent).toMatch(
        /JavaScriptが必要です.*JavaScript is required/s,
      );
    },
  );

  it("インラインスクリプトのハッシュを除き、Workerの応答と同じセキュリティヘッダーを返す", async () => {
    const staticResponse = await server.fetch("/");
    const workerResponse = await server.fetch("/api/unknown");

    expect(workerResponse.status).toBe(404);
    expect(
      staticResponse.headers.get("content-security-policy")?.replaceAll(/ 'sha256-[^']+'/g, ""),
    ).toBe(workerResponse.headers.get("content-security-policy"));
    for (const name of [
      "permissions-policy",
      "strict-transport-security",
      "x-frame-options",
      "x-content-type-options",
      "referrer-policy",
    ]) {
      expect(staticResponse.headers.get(name), name).toBe(workerResponse.headers.get(name));
    }
  });
});

// --------------------------------------------------

/**
 * ブラウザと同じくHTMLを解析する。
 */
function parseHtml(html: string) {
  const { DOMParser } = new Window();
  return new DOMParser().parseFromString(html, "text/html");
}

/**
 * `src`を持たないスクリプトの本文のSHA-256をbase64で返す。
 */
function inlineScriptHashesOf(document: ReturnType<typeof parseHtml>): string[] {
  return [...document.querySelectorAll("script:not([src])")].map((script) =>
    createHash("sha256")
      .update(script.textContent ?? "")
      .digest("base64"),
  );
}
