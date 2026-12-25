import { expect, test } from "../support/e2e-fixtures";

/**
 * ログインしていない利用者が、ホーム・文書・規約を読めることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発品質検査テスト
 */
test.describe("未ログインの画面", () => {
  test("ホームに紹介とログインの入口を表示する", async ({ page }) => {
    await page.goto("/");

    const main = page.getByRole("main");
    await expect(
      main.getByRole("heading", { level: 1, name: "貢献への評価を、ポイントとして記録する。" }),
    ).toBeVisible();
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

  test("存在しないURLでは、SPAのシェルを描き直さずにページが見つからないことを表示する", async ({
    page,
  }) => {
    const pageErrors: Error[] = [];
    page.on("pageerror", (error) => pageErrors.push(error));

    await page.goto("/no-such-page");

    await expect(
      page.getByRole("heading", { level: 1, name: "ページが見つかりません" }),
    ).toBeVisible();
    // シェルとの不一致で文書全体を描き直すと、描画前のスクリプトが付けた配色の属性が消える。
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    expect(pageErrors).toEqual([]);
  });

  test("SPAの画面を直接開くと、ホームのリンクを現在のページとしない", async ({ page }) => {
    await page.goto("/search");

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // SPAのシェルは`/`の画面として作るため、シェルのままの属性が残ると、ホームが現在のページと読み上げられる。
    const homeLink = page.getByRole("banner").getByRole("link", { name: "ホーム" });
    await expect(homeLink).not.toHaveAttribute("aria-current", "page");
  });

  test("ホームを直接開くと、ホームのリンクを現在のページとする", async ({ page }) => {
    await page.goto("/");

    const homeLink = page.getByRole("banner").getByRole("link", { name: "ホーム" });
    await expect(homeLink).toHaveAttribute("aria-current", "page");
  });
});
