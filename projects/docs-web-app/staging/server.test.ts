import { describe, expect, it } from "vite-plus/test";

import { app } from "./server.ts";

const env = {
  ASSETS: { fetch: async (request: Request) => new Response(new URL(request.url).pathname) },
  BASIC_AUTH_USERNAME: "tester",
  BASIC_AUTH_PASSWORD: "secret",
};

/** Basic認証のヘッダーを付けて、stagingのWorkerを呼ぶ。 */
const request = (path: string, credentials?: string, bindings: Partial<typeof env> = env) =>
  app.request(
    path,
    credentials ? { headers: { Authorization: `Basic ${btoa(credentials)}` } } : {},
    bindings,
  );

describe("stagingのBasic認証", () => {
  it.each(["/", "/_astro/global.css", "/data/summary.json"])(
    "資格情報のない%sへの要求は、401にする",
    async (path) => {
      const response = await request(path);

      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toMatch(/^Basic /);
    },
  );

  it("資格情報が違う要求は、401にする", async () => {
    expect((await request("/", "tester:wrong")).status).toBe(401);
  });

  it("資格情報が正しい要求には、静的ファイルを返す", async () => {
    const response = await request("/about/", "tester:secret");

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("/about/");
  });

  it("資格情報が登録されていなければ、静的ファイルを返さない", async () => {
    expect((await request("/", "undefined:undefined", { ASSETS: env.ASSETS })).ok).toBe(false);
  });
});
