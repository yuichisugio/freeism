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
