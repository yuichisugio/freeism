import { expect, signedInTest as test } from "../support/e2e-fixtures";

/**
 * ログインした利用者が、ホーム・設定・通知を使えることを確かめる。
 * Sessionは、Better AuthのTest Utilsで作ったCookieで用意する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発品質検査テスト
 */
test.describe("ログイン後の画面", () => {
  test("ホームに受領の案内と、サイドバーに通知の入口を表示する", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1, name: "ポイント" })).toBeVisible();
    await expect(page.getByText(/まだポイントはありません。/)).toBeVisible();
    await expect(page.getByRole("link", { name: "通知" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "アカウントのメニュー: 仮ユーザー" }),
    ).toBeVisible();
  });

  test("サイドバーと設定の一覧から、それぞれの画面を開く", async ({ page }) => {
    await page.goto("/");
    const sidebar = page.getByRole("navigation", { name: "サイト内の移動" });
    for (const name of ["履歴", "交換", "譲渡", "管理"]) {
      await sidebar.getByRole("link", { name }).click();
      await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    }

    await sidebar.getByRole("link", { name: "設定" }).click();
    const settings = page.getByRole("navigation", { name: "設定の画面" });
    for (const name of ["ポイントの公開", "ログイン手段", "データの出力と復元", "プロフィール"]) {
      await settings.getByRole("link", { name }).click();
      await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    }
  });

  test("お知らせを通知の一覧に表示し、すべて既読にする", async ({
    page,
    database,
    signedInUserId,
  }) => {
    await database.insertAnnouncement(signedInUserId, "E2Eのお知らせ");
    await page.goto("/");

    await page.getByRole("link", { name: "通知（未読1件）" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "通知" })).toBeVisible();
    const list = page.getByRole("list", { name: "通知の一覧" });
    await expect(list.getByRole("link", { name: "E2Eのお知らせ" })).toBeVisible();
    await expect(page.getByText("未読1件")).toBeVisible();
    await page.getByRole("button", { name: "すべて既読にする" }).click();
    await expect(page.getByText("未読0件")).toBeVisible();
  });
});
