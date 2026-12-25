import { expect, test } from "./smoke-test.ts";

const SCREENS = [
  { path: "/", heading: "ポイントで競り、必要な人へ届ける" },
  { path: "/terms", heading: "利用規約" },
];

test("JavaScriptとCSSを読み込み、画面からAPIを呼んで一覧を表示する", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(String(error)));
  page.on("requestfailed", (request) => problems.push(request.url()));
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) problems.push(message.text());
  });
  const listResponse = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/v1/auctions",
  );

  await page.goto("/auctions");

  expect((await listResponse).status()).toBe(200);
  await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
  expect(problems).toEqual([]);
});

for (const { path, heading } of SCREENS) {
  test(`${path}は、JavaScriptが無効なら案内を出し、有効にして読み込み直すと通常の表示に戻る`, async ({
    browser,
    page,
    baseURL,
  }) => {
    const notice = /JavaScriptが必要です/;
    const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
    const pageWithoutScript = await context.newPage();
    await pageWithoutScript.goto(path);
    await expect(pageWithoutScript.getByText(notice)).toBeVisible();
    await context.close();

    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expect(page.getByText(notice)).toBeHidden();
  });
}
