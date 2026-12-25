import type { Page } from "@playwright/test";

import { expectContributionBalance, getDetail, loseNextResponse } from "../support/e2e-actions.ts";
import { expect, test } from "../support/e2e-test.ts";

// 1個50ポイントで即決でき、入札のない20個の見本。
const AUCTION_PATH = "/auctions/auction-no-bids";
const TITLE = "入札のない出品";

test("即時購入は、残高があれば成立し、足りなければ不成立になって数量が戻る", async ({
  openPageAs,
}) => {
  const buyer = await openPageAs("user-bidder");
  const poorBuyer = await openPageAs("user-poor");

  await test.step("残高のある利用者の購入が成立する", async () => {
    await buyer.goto(AUCTION_PATH);
    await reviewPurchase(buyer, 2);
    await buyer.getByRole("button", { name: "購入を確定する" }).click();
    await expect(buyer.getByText("購入が成立しました。")).toBeVisible();
    await expect(getDetail(buyer, "残り数量")).toHaveText("18 / 20個");
    await expectContributionBalance(buyer, "99,900");
  });

  await test.step("残高のない利用者の購入は不成立になる", async () => {
    await poorBuyer.goto(AUCTION_PATH);
    await reviewPurchase(poorBuyer, 3);
    await poorBuyer.getByRole("button", { name: "購入を確定する" }).click();
    await expect(poorBuyer.getByText("購入は成立しませんでした。")).toBeVisible();
    await expect(getDetail(poorBuyer, "残り数量")).toHaveText("18 / 20個");
    await poorBuyer.getByRole("link", { name: "精算を見る" }).click();
    await expect(poorBuyer.getByText("理由：残高不足")).toBeVisible();
  });
});

test("購入の応答が届かず確定し直しても、購入と引き落としは1回になる", async ({
  page,
  signInAs,
}) => {
  await signInAs("user-bidder");
  await page.goto(AUCTION_PATH);
  await reviewPurchase(page, 2);

  await test.step("サーバーは受け付けたが、応答が届かない", async () => {
    const getStatus = await loseNextResponse(page, "/api/v1/auctions/*/buy-now");
    await page.getByRole("button", { name: "購入を確定する" }).click();
    await expect(page.getByText("サーバーに接続できませんでした。")).toBeVisible();
    expect(getStatus()).toBe(202);
  });

  await test.step("確定し直すと、1回目の購入の結果が出る", async () => {
    await page.getByRole("button", { name: "購入を確定する" }).click();
    await expect(page.getByText("購入が成立しました。")).toBeVisible();
    await expect(getDetail(page, "残り数量")).toHaveText("18 / 20個");
  });

  await test.step("決済履歴は1件で、残高も1回分だけ減っている", async () => {
    await page.goto("/me/histories/settlements");
    await expect(page.getByRole("link", { name: TITLE })).toHaveCount(1);
    await expectContributionBalance(page, "99,900");
  });
});

/** 数量を入れて、購入の確認へ進む。 */
async function reviewPurchase(page: Page, quantity: number) {
  const submit = page.getByRole("button", { name: "即決価格で購入" });
  const form = page.locator("form").filter({ has: submit });
  await form.getByRole("textbox", { name: "数量" }).fill(String(quantity));
  await submit.click();
  await expect(page.getByRole("heading", { name: "購入の確認" })).toBeVisible();
}
