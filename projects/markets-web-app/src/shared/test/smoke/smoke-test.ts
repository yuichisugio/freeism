import { test as base } from "@playwright/test";

/**
 * 配信後の疎通確認のテスト。
 * `request`は、転送先を自動で取得せず、最初の応答を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#実環境での確認
 */
export const test = base.extend({
  request: async ({ playwright, baseURL }, use) => {
    const request = await playwright.request.newContext({ baseURL, maxRedirects: 0 });
    await use(request);
    await request.dispose();
  },
});

export { expect } from "@playwright/test";
