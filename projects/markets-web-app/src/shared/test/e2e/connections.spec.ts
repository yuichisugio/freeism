import { expectContributionBalance } from "../support/e2e-actions.ts";
import { expect, test } from "../support/e2e-test.ts";

test("Points連携を解除し、別人の名義は断られ、同じ名義で再認可する", async ({ page, signInAs }) => {
  await signInAs("user-leaving");
  await page.goto("/settings/points-connection");

  await test.step("解除すると、残高を取得しなくなる", async () => {
    await page.getByRole("button", { name: "解除" }).click();
    await page
      .getByRole("alertdialog", { name: "Points連携を解除しますか？" })
      .getByRole("button", { name: "解除" })
      .click();
    await expect(page.getByText("Points連携を解除しました。")).toBeVisible();
    await page.goto("/");
    await expect(page.getByText("残高を取得するには、再認可が必要です。")).toBeVisible();
  });

  await test.step("別のアカウントが連携している名義は、連携できない", async () => {
    await page.goto("/settings/points-connection");
    await page.getByRole("button", { name: "再認可する" }).click();
    await page.getByRole("link", { name: "佐藤工房（Points）", exact: true }).click();
    await expect(page.getByText(/^このPoints名義は連携できません。/)).toBeVisible();
  });

  await test.step("元の名義で再認可すると、残高が戻る", async () => {
    await page.getByRole("button", { name: "再認可する" }).click();
    await page.getByRole("link", { name: "退会を試す人（Points）", exact: true }).click();
    await expect(page.getByText("Pointsと連携しました。")).toBeVisible();
    await expectContributionBalance(page, "100");
  });
});

test("Accountsと連携すると公開プロフィールに載り、解除すると消える", async ({
  page,
  signInAs,
  openPageAs,
}) => {
  await signInAs("user-unlinked");
  const visitor = await openPageAs("user-bidder");
  const profilePath = "/users/user-unlinked";

  await test.step("連携すると、確認済みの外部アカウントが誰にでも見える", async () => {
    await page.goto("/settings/accounts-connection");
    await page.getByRole("button", { name: "Accountsへ進む" }).click();
    await page.getByRole("link", { name: "未連携・外部アカウント3件", exact: true }).click();
    await expect(page.getByText("Accountsと連携しました。")).toBeVisible();
    await visitor.goto(profilePath);
    await expect(visitor.getByText("spare-user", { exact: true })).toBeVisible();
    await expect(visitor.getByText("Accountsで確認済み").first()).toBeVisible();
  });

  await test.step("解除すると、公開プロフィールから消える", async () => {
    await page.getByRole("button", { name: "解除" }).click();
    await page
      .getByRole("alertdialog", { name: "Accounts連携を解除しますか？" })
      .getByRole("button", { name: "解除" })
      .click();
    await expect(page.getByText("Accounts連携を解除しました。")).toBeVisible();
    await visitor.reload();
    await expect(visitor.getByText("外部アカウントはありません。")).toBeVisible();
  });
});
