import { type APIRequestContext, expect, test as base } from "@playwright/test";

/**
 * 疎通確認の対象の環境。
 * stagingとPRプレビューは画面と静的ファイルにBASIC認証が掛かり、本番は掛からない。
 */
const SMOKE_ENVIRONMENTS = ["staging", "preview", "production"] as const;

type SmokeEnvironment = (typeof SMOKE_ENVIRONMENTS)[number];

/**
 * 疎通確認の対象。
 */
export interface SmokeTarget {
  origin: string;
  environment: SmokeEnvironment;
  usesBasicAuth: boolean;
}

/**
 * 環境変数`POINTS_SMOKE_BASE_URL`・`POINTS_SMOKE_ENVIRONMENT`から、疎通確認の対象を読む。
 * どちらかが無いか、環境の種類が不明なら、確認を始めずに失敗させる。
 * @see ../../../../playwright.smoke.config.ts
 */
export function readSmokeTarget(): SmokeTarget {
  const baseUrl = process.env.POINTS_SMOKE_BASE_URL;
  const environment = SMOKE_ENVIRONMENTS.find(
    (value) => value === process.env.POINTS_SMOKE_ENVIRONMENT,
  );
  if (baseUrl === undefined || environment === undefined) {
    throw new Error(
      `POINTS_SMOKE_BASE_URL and POINTS_SMOKE_ENVIRONMENT (${SMOKE_ENVIRONMENTS.join(" | ")}) are required`,
    );
  }
  return {
    origin: new URL(baseUrl).origin,
    environment,
    usesBasicAuth: environment !== "production",
  };
}

// --------------------------------------------------

/**
 * 配信後の疎通確認で使うPlaywrightのテスト。
 * `anonymousRequest`は資格情報を持たず、`credentialedRequest`は`use.httpCredentials`を持つ。
 * Playwrightは指定しなかった項目へ`use`の値を入れるため、`anonymousRequest`は資格情報に`undefined`を明示する。
 * どちらも転送先を自動で取得せず、最初の応答を確かめる。
 */
export const test = base.extend<{
  anonymousRequest: APIRequestContext;
  credentialedRequest: APIRequestContext;
}>({
  anonymousRequest: async ({ playwright, baseURL }, use) => {
    const request = await playwright.request.newContext({
      baseURL,
      httpCredentials: undefined,
      maxRedirects: 0,
    });
    await use(request);
    await request.dispose();
  },

  credentialedRequest: async ({ playwright, baseURL, httpCredentials }, use) => {
    const request = await playwright.request.newContext({
      baseURL,
      httpCredentials,
      maxRedirects: 0,
    });
    await use(request);
    await request.dispose();
  },
});

/**
 * 画面のHTMLと、そのHTMLが読み込むJavaScript・CSSを取得できることを確かめる。
 * HTMLにはCSPのヘッダーが付くことも確かめる。
 */
export async function expectPageWithAssets(
  request: APIRequestContext,
  path: string,
): Promise<void> {
  const response = await request.get(path);
  expect(response.status(), path).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/html");
  expect(response.headers()["content-security-policy"]).toContain("default-src 'none'");

  const html = await response.text();
  const scripts = [...html.matchAll(/<script\b[^>]*\ssrc="([^"]+)"/g)].map((match) => match[1]!);
  const stylesheets = [...html.matchAll(/<link\b[^>]*>/g)]
    .map(([tag]) => tag)
    .filter((tag) => tag.includes('rel="stylesheet"'))
    .map((tag) => /\shref="([^"]+)"/.exec(tag)?.[1] ?? "");
  expect(scripts.length, `${path}のJavaScript`).toBeGreaterThan(0);
  expect(stylesheets.length, `${path}のCSS`).toBeGreaterThan(0);
  for (const [assets, contentType] of [
    [scripts, "javascript"],
    [stylesheets, "text/css"],
  ] as const) {
    for (const asset of assets) {
      const assetResponse = await request.get(asset);
      expect(assetResponse.status(), asset).toBe(200);
      expect(assetResponse.headers()["content-type"], asset).toContain(contentType);
    }
  }
}

export { expect } from "@playwright/test";
