import type { Page } from "@playwright/test";

import {
  chooseAccountMenuItem,
  chooseGoogleAccount,
  expectContributionBalance,
  placeBid,
} from "../support/e2e-actions.ts";
import { expect, test } from "../support/e2e-test.ts";

test("複数のアカウントを追加し、切り替えて、ログアウトする", async ({ page }) => {
  await page.goto("/");

  await test.step("1つ目でログインし、2つ目を追加する", async () => {
    await page.getByRole("banner").getByRole("button", { name: "ログイン" }).click();
    await chooseGoogleAccount(page, "山田太郎");
    await expectCurrentAccount(page, "山田太郎");
    await chooseAccountMenuItem(page, "アカウントを追加");
    await chooseGoogleAccount(page, "退会を試す人");
    await expectCurrentAccount(page, "退会を試す人");
    await expectContributionBalance(page, "100");
  });

  await test.step("切り替えると、切り替えた先の情報になる", async () => {
    await page.getByRole("button", { name: /^アカウントのメニュー：/ }).click();
    await page.getByRole("menuitemradio", { name: "山田太郎" }).click();
    await expectCurrentAccount(page, "山田太郎");
    await expectContributionBalance(page, "100,000");
  });

  await test.step("1つをログアウトしても、もう1つは残る", async () => {
    await chooseAccountMenuItem(page, "アカウントの一覧");
    await page.getByRole("button", { name: "山田太郎をログアウト" }).click();
    await expect(page.getByRole("button", { name: "山田太郎を選ぶ" })).toBeHidden();
    await page.getByRole("button", { name: "退会を試す人を選ぶ" }).click();
    await expectCurrentAccount(page, "退会を試す人");
  });

  await test.step("すべてログアウトすると、未ログインに戻る", async () => {
    await chooseAccountMenuItem(page, "このブラウザの全アカウントをログアウト");
    await expect(page.getByRole("banner").getByRole("button", { name: "ログイン" })).toBeVisible();
  });
});

test("取引が終わってから退会し、同じログイン手段で再開する", async ({
  page,
  signInAs,
  endAuction,
}) => {
  await signInAs("user-leaving");

  await test.step("入札したオークションの開催中は、退会できない", async () => {
    await page.goto("/auctions/auction-no-bids");
    await placeBid(page, { price: "5" });
    await closeAccount(page);
    await expect(page.getByText("進行中の取引があるため、退会できません。")).toBeVisible();
    await expect(page.getByRole("link", { name: "入札のない出品" })).toBeVisible();
  });

  await test.step("精算まで終わると退会でき、公開プロフィールが見えなくなる", async () => {
    await endAuction("auction-no-bids");
    await page.goto("/notifications");
    await expect(
      page.getByRole("link", { name: "「入札のない出品」を落札しました" }),
    ).toBeVisible();
    await closeAccount(page);
    await expect(page.getByRole("banner").getByRole("button", { name: "ログイン" })).toBeVisible();
    await page.goto("/users/user-leaving");
    await expect(page.getByText("見つかりませんでした。")).toBeVisible();
  });

  await test.step("ログインし直して再開すると、取引の記録が残っている", async () => {
    await page.goto("/");
    await page.getByRole("banner").getByRole("button", { name: "ログイン" }).click();
    await chooseGoogleAccount(page, "退会を試す人");
    await page.getByRole("button", { name: "再開する" }).click();
    await expect(page.getByRole("textbox", { name: "表示名" })).toHaveValue("仮ユーザー");
    await page.goto("/me/histories/settlements");
    await expect(page.getByRole("link", { name: "入札のない出品" })).toBeVisible();
  });
});

async function expectCurrentAccount(page: Page, name: string) {
  await expect(
    page.getByRole("button", { name: `アカウントのメニュー：${name}`, exact: true }),
  ).toBeVisible();
}

/** 設定の画面から、退会を確定する。 */
async function closeAccount(page: Page) {
  await page.goto("/settings");
  await page.getByRole("button", { name: "退会する" }).click();
  await page
    .getByRole("alertdialog", { name: "退会しますか？" })
    .getByRole("button", { name: "退会する" })
    .click();
}
