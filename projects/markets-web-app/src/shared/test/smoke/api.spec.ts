import { expect, test } from "./smoke-test.ts";

test("公開のAPIは、ログインせずにD1の一覧を返す", async ({ request }) => {
  const response = await request.fetch("/api/v1/auctions", { method: "QUERY", data: {} });

  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ data: expect.any(Array) });
});

test("ログインが必要なAPIは、BASIC認証ではなくログインを求める", async ({ request }) => {
  const response = await request.fetch("/api/v1/me/auctions", { method: "QUERY", data: {} });

  expect(response.status()).toBe(401);
  expect(response.headers()["www-authenticate"] ?? "").not.toContain("Basic");
  expect(await response.json()).toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
});

test("ほかのサイトの画面からの更新を拒否する", async ({ request }) => {
  const response = await request.post("/api/v1/auctions", {
    headers: { origin: "https://attacker.example", "content-type": "text/plain" },
    data: "{}",
  });

  expect(response.status()).toBe(403);
  expect(await response.json()).toMatchObject({ code: "REQUEST_ORIGIN_REJECTED" });
});
