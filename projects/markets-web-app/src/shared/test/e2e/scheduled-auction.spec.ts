import { getDetail } from "../support/e2e-actions.ts";
import { expect, test } from "../support/e2e-test.ts";

const NEW_TITLE = "色を選べる木の皿";

test("開始前の出品を、編集してから取り消す", async ({ page, signInAs, openPageAs }) => {
  await signInAs("user-seller");
  const visitor = await openPageAs("user-bidder");
  await page.goto("/auctions/auction-scheduled");

  await test.step("商品名と販売数量を変えると、ほかの利用者にも変えた内容が見える", async () => {
    await page.getByRole("link", { name: "編集", exact: true }).click();
    await page.getByRole("textbox", { name: "商品名" }).fill(NEW_TITLE);
    await page.getByRole("textbox", { name: "販売数量" }).fill("7");
    await page.getByRole("button", { name: "確認する" }).click();
    await page.getByRole("button", { name: "変更を保存する" }).click();
    await expect(page.getByText("変更を保存しました。")).toBeVisible();

    await visitor.goto("/auctions/auction-scheduled");
    await expect(visitor.getByRole("heading", { level: 1, name: NEW_TITLE })).toBeVisible();
    await expect(getDetail(visitor, "残り数量")).toHaveText("7 / 7個");
    await expect(visitor.getByText("開始前です。")).toBeVisible();
  });

  await test.step("取り消すと、ほかの利用者の画面でも取り消しになる", async () => {
    await page.getByRole("button", { name: "出品を取り消す" }).click();
    await page
      .getByRole("alertdialog", { name: `「${NEW_TITLE}」の出品を取り消しますか？` })
      .getByRole("button", { name: "出品を取り消す" })
      .click();
    await expect(page.getByText("出品を取り消しました。")).toBeVisible();
    await visitor.reload();
    await expect(visitor.getByText("この出品は取り消されました。")).toBeVisible();
  });
});
