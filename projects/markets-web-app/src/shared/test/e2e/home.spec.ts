import { expect, test } from "../support/e2e-test.ts";

test("未ログインでホームが開く", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "ログイン" }).first()).toBeVisible();
});
