import { devices } from "@playwright/test";

import { getDetail } from "../support/e2e-actions.ts";
import { expect, test } from "../support/e2e-test.ts";

test.use(devices["Pixel 7"]);

test("スマートフォンの幅で、英語に切り替えて入札し、日本語に戻す", async ({ page, signInAs }) => {
  await signInAs("user-bidder");
  await page.goto("/auctions/auction-no-bids");

  await test.step("メニューから英語に切り替えると、読み込み直しても英語のまま", async () => {
    await page.getByRole("button", { name: "メニューを開く" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "English" }).click();
    await page.getByRole("button", { name: "Close menu" }).click();
    await page.reload();
    await expect(page.getByRole("region", { name: "Bid and buy" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });

  await test.step("横にはみ出さない画面で入札する", async () => {
    const panel = page.getByRole("region", { name: "Bid and buy" });
    await panel.getByRole("textbox", { name: "Bid (each)" }).fill("5");
    await panel.getByRole("button", { name: "Review" }).click();
    // スマートフォンの再現では、はみ出すと`window.innerWidth`も広がるため、`clientWidth`と比べる。
    expect(
      await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth - clientWidth;
      }),
    ).toBe(0);
    await panel.getByRole("button", { name: "Place bid" }).click();
    await expect(panel.getByText("Your bid was accepted.")).toBeVisible();
    await expect(getDetail(page, "Allocated")).toHaveText("1");
  });

  await test.step("日本語に戻しても、受け付けた入札が見える", async () => {
    await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "日本語" }).click();
    await page.getByRole("button", { name: "メニューを閉じる" }).click();
    await expect(getDetail(page, "自分の入札")).toContainText("5");
  });
});
