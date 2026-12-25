import { expect, signedInTest as test } from "../support/e2e-fixtures";

/**
 * 交換の確認から確定までを画面で行い、結果の通知が届くことを確かめる。
 * 交換元の最小単位1、交換先の最小単位0.1、倍率0.35、残高3で、上限3を指定する。
 * このとき実消費額は2、実受取額は0.7、交換後の残高は交換元1・交換先0.7になる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発品質検査テスト
 */
test("交換を確認してから確定し、結果を通知で受け取る", async ({
  page,
  database,
  signedInUserId,
}) => {
  const sourceId = await database.insertEvaluationCriterion({
    name: "E2Eの交換元",
    minimumUnit: "1",
    updatedByUserId: signedInUserId,
  });
  const targetId = await database.insertEvaluationCriterion({
    name: "E2Eの交換先",
    minimumUnit: "0.1",
    updatedByUserId: signedInUserId,
  });
  await database.insertExchangeRate(sourceId, targetId, "0.35");
  await database.insertPointAccount(signedInUserId, sourceId, "3");
  await database.insertPointAccount(signedInUserId, targetId, "0");

  await page.goto(`/settings/exchange?source=${sourceId}&target=${targetId}`);
  await page.getByRole("textbox", { name: "消費上限" }).fill("3");
  await page.getByRole("button", { name: "確認する" }).click();

  await expect(page.getByRole("heading", { name: "内容の確認" })).toBeVisible();
  await expect(page.getByText("E2Eの交換元 1 / E2Eの交換先 0.7")).toBeVisible();
  await page.getByRole("button", { name: "確定する" }).click();

  await expect(page.getByText("交換しました。")).toBeVisible();
  await page.goto("/notifications");
  await expect(
    page.getByRole("list", { name: "通知の一覧" }).getByRole("link", {
      name: "交換によるポイントの増減",
    }),
  ).toBeVisible();
});
