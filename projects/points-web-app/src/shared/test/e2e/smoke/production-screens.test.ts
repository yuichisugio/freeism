import { expect, readSmokeTarget, test } from "../../support/smoke-fixtures";

/**
 * 本番の配信後に、ブラウザで主要な画面を表示できることを確かめる。
 * BASIC認証付きの環境（stagingとPRプレビュー）の画面は、運営者が確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#実環境での確認
 */
const target = readSmokeTarget();

test.skip(target.usesBasicAuth, "ブラウザでの確認は本番だけで行う");

test("JavaScript・CSSを読み込み、画面からAPIを呼んでホームを表示する", async ({ page }) => {
  const failedAssets: string[] = [];
  page.on("response", (response) => {
    const type = response.request().resourceType();
    if ((type === "script" || type === "stylesheet") && !response.ok()) {
      failedAssets.push(response.url());
    }
  });
  const sessionResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/auth/get-session"),
  );

  await page.goto("/");

  expect((await sessionResponse).status()).toBe(200);
  await expect(
    page
      .getByRole("main")
      .getByRole("heading", { level: 1, name: "貢献への評価を、ポイントとして記録する。" }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.styleSheets.length)).toBeGreaterThan(0);
  expect(failedAssets).toEqual([]);
});

test("JavaScriptが無効なら案内を表示し、有効にして読み込み直すと通常の表示にする", async ({
  browser,
  page,
}) => {
  const context = await browser.newContext({ baseURL: target.origin, javaScriptEnabled: false });
  const disabledPage = await context.newPage();
  for (const path of ["/", "/terms"]) {
    await disabledPage.goto(path);
    await expect(disabledPage.getByText(/JavaScriptが必要です/)).toBeVisible();
  }
  await context.close();

  await page.goto("/");
  await expect(
    page
      .getByRole("main")
      .getByRole("heading", { level: 1, name: "貢献への評価を、ポイントとして記録する。" }),
  ).toBeVisible();
  await page.goto("/terms");
  await expect(page.getByRole("heading", { level: 1, name: "利用規約" })).toBeVisible();
  await expect(page.getByText(/JavaScriptが必要です/)).toBeHidden();
});
