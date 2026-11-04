import { createHash } from "node:crypto";

import { Window } from "happy-dom";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { createTestHarness } from "wrangler";

import { TEST_SECRETS } from "../support/test-secrets";

/**
 * `vp build`の出力を、Wranglerの`createTestHarness()`で起動する。
 * `dist/server/.dev.vars`の値を使わないよう、secretsを明示する。
 */
const server = createTestHarness({
  workers: [{ configPath: "./dist/server/wrangler.json", secrets: TEST_SECRETS }],
});

beforeAll(async () => {
  await server.listen();
});

afterAll(async () => {
  await server.close();
});

/**
 * ビルドした静的配信の`_headers`と、Workerの応答のセキュリティヘッダーを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#セキュリティヘッダー
 */
describe("静的配信のセキュリティヘッダー", () => {
  it("SPAの初期HTMLのインラインスクリプトのSHA-256を、すべてCSPで許可する", async () => {
    const response = await server.fetch("/");

    expect(response.status).toBe(200);
    const hashes = inlineScriptHashesOf(await response.text());
    expect(hashes.length).toBeGreaterThan(0);
    const contentSecurityPolicy = response.headers.get("content-security-policy") ?? "";
    for (const hash of hashes) expect(contentSecurityPolicy).toContain(`'sha256-${hash}'`);
  });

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
 * ブラウザと同じくHTMLを解析し、`src`を持たないスクリプトの本文のSHA-256をbase64で返す。
 */
function inlineScriptHashesOf(html: string): string[] {
  const window = new Window();
  const document = new window.DOMParser().parseFromString(html, "text/html");
  return [...document.querySelectorAll("script:not([src])")].map((script) =>
    createHash("sha256")
      .update(script.textContent ?? "")
      .digest("base64"),
  );
}
