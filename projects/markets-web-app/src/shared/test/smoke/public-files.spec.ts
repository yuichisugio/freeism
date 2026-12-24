import { expect, test } from "./smoke-test.ts";

for (const path of ["/", "/terms"]) {
  test(`${path}のHTMLと、そのJavaScript・CSSを、CSPを付けて返す`, async ({ request }) => {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-security-policy"]).toContain("default-src 'none'");

    const files = [...(await response.text()).matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(
      ([, file]) => file!,
    );
    expect(files).toContainEqual(expect.stringMatching(/\.js$/));
    expect(files).toContainEqual(expect.stringMatching(/\.css$/));
    for (const file of new Set(files)) {
      // 消えたファイルにも200で`index.html`を返すため、種類でも確かめる。
      const { "content-type": type } = (await request.get(file)).headers();
      expect(type, file).toContain(file.endsWith(".css") ? "text/css" : "javascript");
    }
  });
}

test("公開プロフィールの画面を、検索結果に載せない", async ({ request }) => {
  const response = await request.get("/users/unknown");

  expect(response.status()).toBe(200);
  expect(response.headers()["x-robots-tag"]).toBe("noindex");
});
