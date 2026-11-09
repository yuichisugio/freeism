import { expect, test } from "@playwright/test";

/**
 * ログインしていない利用者が、ホーム・文書・規約を読めることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発品質検査テスト
 */
test.describe("未ログインの画面", () => {
  test("ホームに紹介とログインの入口を表示する", async ({ page }) => {
    await page.goto("/");

    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { level: 1, name: "Freeism Points" })).toBeVisible();
    await expect(main.getByRole("button", { name: "ログイン" })).toBeVisible();
    await expect(main.getByRole("link", { name: "ドキュメントを読む" })).toBeVisible();
  });

  test("ホームから文書へ移動し、目次から規約を開く", async ({ page }) => {
    await page.goto("/");

    await page.getByRole("main").getByRole("link", { name: "ドキュメントを読む" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "ドキュメント" })).toBeVisible();
    await page
      .getByRole("navigation", { name: "サイトの情報" })
      .getByRole("link", { name: "利用規約" })
      .click();

    await expect(page).toHaveURL(/\/terms$/);
    await expect(page.getByRole("heading", { level: 1, name: "利用規約" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "第1条（適用）" })).toBeVisible();
  });
});
