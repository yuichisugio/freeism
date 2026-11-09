import { expect, test } from "../support/e2e-fixtures";

/**
 * ログインした利用者が、ホーム・設定・通知を使えることを確かめる。
 * Sessionは、Better AuthのTest Utilsで作ったCookieで用意する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発品質検査テスト
 */
test.describe("ログイン後の画面", () => {
  test("ホームに残高と通知の入口を表示する", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1, name: "ホーム" })).toBeVisible();
    await expect(page.getByText("まだポイントはありません。")).toBeVisible();
    await expect(page.getByRole("link", { name: "通知を見る" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "アカウントのメニュー: 仮ユーザー" }),
    ).toBeVisible();
  });

  test("設定のタブを切り替えて、それぞれの画面を開く", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.getByRole("heading", { level: 1, name: "設定" })).toBeVisible();

    const tabs = page.getByRole("tablist", { name: "設定の画面" });
    for (const name of ["ポイントと履歴", "ポイントの交換", "ログイン手段", "データの出力と復元"]) {
      await tabs.getByRole("tab", { name }).click();
      await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    }
    await tabs.getByRole("tab", { name: "プロフィール" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "設定" })).toBeVisible();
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
