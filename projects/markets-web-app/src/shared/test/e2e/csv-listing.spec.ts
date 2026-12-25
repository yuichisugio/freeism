import type { Page } from "@playwright/test";

import { loseNextResponse } from "../support/e2e-actions.ts";
import { expect, test } from "../support/e2e-test.ts";

const DAY = 24 * 60 * 60 * 1_000;
const TITLES = ["CSVの本立て", "CSVの写真立て"];

test("CSVの誤りを直して、まとめて出品する", async ({ page, signInAs }) => {
  await signInAs("user-seller");
  await page.goto("/auctions/import");

  await test.step("誤りがあると、行と列を示して、出品へ進めない", async () => {
    await chooseCsv(page, ["0", "いくつか"]);
    const errors = page.getByRole("table", { name: "2か所に誤りがあります" });
    await expect(errors.getByRole("row", { name: "2 quantity" })).toBeVisible();
    await expect(errors.getByRole("row", { name: "3 quantity" })).toBeVisible();
    await expect(page.getByRole("button", { name: "すべて出品する" })).toBeHidden();
  });

  await test.step("直したCSVを選び直して、すべて出品する", async () => {
    await chooseCsv(page, ["1", "2"]);
    await expect(page.getByRole("heading", { name: "内容の確認（2件）" })).toBeVisible();
    await page.getByRole("button", { name: "すべて出品する" }).click();
    await expect(page.getByText("2件を出品しました。")).toBeVisible();
    for (const title of TITLES) await expect(page.getByRole("link", { name: title })).toBeVisible();
  });
});

test("CSVの出品の応答が届かず確定し直しても、1回分だけ出品する", async ({ page, signInAs }) => {
  await signInAs("user-seller");
  await page.goto("/auctions/import");
  await chooseCsv(page, ["1", "2"]);

  await test.step("サーバーは受け付けたが、応答が届かない", async () => {
    const getStatus = await loseNextResponse(page, "/api/v1/auctions/import");
    await page.getByRole("button", { name: "すべて出品する" }).click();
    await expect(page.getByText("サーバーに接続できませんでした。")).toBeVisible();
    expect(getStatus()).toBe(201);
  });

  await test.step("確定し直すと、1回目の出品の結果が出て、2件だけになる", async () => {
    await page.getByRole("button", { name: "すべて出品する" }).click();
    await expect(page.getByText("2件を出品しました。")).toBeVisible();
    for (const title of TITLES)
      await expect(page.getByRole("link", { name: title })).toHaveCount(1);
  });
});

/** `TITLES`の2件を、行ごとの販売数量を`quantities`にしたCSVとして選ぶ。 */
async function chooseCsv(page: Page, quantities: [string, string]) {
  const startsAt = new Date().toISOString();
  const endsAt = new Date(Date.now() + DAY).toISOString();
  const rows = TITLES.map((title, index) =>
    [
      title,
      "connection-user-seller",
      "criterion-contribution",
      quantities[index],
      startsAt,
      endsAt,
    ].join(","),
  );
  const fileChooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "CSVファイルを選ぶ" }).click();
  await (
    await fileChooser
  ).setFiles({
    name: "auctions.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      ["title,pointsConnectionId,evaluationCriteria,quantity,startsAt,endsAt", ...rows].join("\n"),
    ),
  });
}
