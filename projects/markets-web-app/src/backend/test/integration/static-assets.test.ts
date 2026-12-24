import { createTestServer } from "@cloudflare/test-server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

const server = createTestServer({ workers: [{ projectDir: "." }] });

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
});
