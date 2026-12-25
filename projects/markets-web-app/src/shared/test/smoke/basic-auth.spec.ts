import { expect, test } from "./smoke-test.ts";

for (const path of ["/", "/terms", "/users/unknown", "/openapi.json"]) {
  test(`資格情報のない${path}の要求に、BASIC認証を求める`, async ({ request }) => {
    const response = await request.get(path);

    expect(response.status()).toBe(401);
    expect(response.headers()["www-authenticate"]).toMatch(/^Basic /);
  });
}
