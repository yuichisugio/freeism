import { getDetail, placeBid } from "../support/e2e-actions.ts";
import { expect, test } from "../support/e2e-test.ts";

// 1個の出品に、`user-rival`が10、`user-bidder`が12で入札している見本。
const CONTESTED_ID = "auction-ending-60m";
const CONTESTED_TITLE = "見本を入れてから1時間で終了する出品";
// 開催中で入札のない、20個の見本。
const NO_BIDS_PATH = "/auctions/auction-no-bids";
// 残り300秒以内の入札で300秒延長する見本。
const EXTENDABLE_ID = "auction-open";

test("残高の足りない落札者を除いて次点を繰り上げ、ブラックカウントに数える", async ({
  openPageAs,
  endAuction,
}) => {
  const bidder = await openPageAs("user-bidder");
  const poorBidder = await openPageAs("user-poor");
  const blackCount = getDetail(bidder, "ブラックカウント");
  await bidder.goto("/users/user-poor");
  await expect(blackCount).toContainText("回");
  const countBefore = Number.parseInt((await blackCount.textContent())!, 10);

  await test.step("残高のない利用者が、暫定の落札者になる", async () => {
    await poorBidder.goto(`/auctions/${CONTESTED_ID}`);
    await placeBid(poorBidder, { price: "20" });
    await expect(getDetail(poorBidder, "割当")).toHaveText("1個");
  });

  await test.step("終了すると、次点の利用者が落札する", async () => {
    await endAuction(CONTESTED_ID);
    await poorBidder.goto("/notifications");
    await expect(
      poorBidder.getByRole("link", { name: `「${CONTESTED_TITLE}」を落札できませんでした` }),
    ).toBeVisible();
    await bidder.goto("/notifications");
    await expect(
      bidder.getByRole("link", { name: `「${CONTESTED_TITLE}」を落札しました` }),
    ).toBeVisible();
  });

  await test.step("除かれた本人の決済履歴に理由が出て、公開プロフィールの回数が増える", async () => {
    await poorBidder.goto("/me/histories/settlements");
    const item = poorBidder.getByRole("listitem").filter({ hasText: CONTESTED_TITLE });
    await expect(item).toContainText("残高不足 / ブラックカウントに数えました");
    await bidder.goto("/users/user-poor");
    await expect(blackCount).toContainText(`${countBefore + 1}回`);
  });
});

test("即時購入で売り切れると、終了時刻を待たずに終わる", async ({ openPageAs }) => {
  const buyer = await openPageAs("user-bidder");
  const visitor = await openPageAs("user-rival");
  await buyer.goto(NO_BIDS_PATH);
  await visitor.goto(NO_BIDS_PATH);

  const submit = buyer.getByRole("button", { name: "即決価格で購入" });
  const form = buyer.locator("form").filter({ has: submit });
  await form.getByRole("textbox", { name: "数量" }).fill("20");
  await submit.click();
  await buyer.getByRole("button", { name: "購入を確定する" }).click();

  for (const watcher of [buyer, visitor]) {
    await expect(watcher.getByText("このオークションは終了しました。")).toBeVisible();
    await expect(getDetail(watcher, "残り数量")).toHaveText("0 / 20個");
    await expect(getDetail(watcher, "状態")).toContainText("終了予定");
  }
});

test("終了の直前に入札すると、開いている画面の終了日時が延びる", async ({
  openPageAs,
  moveEnd,
}) => {
  await moveEnd(EXTENDABLE_ID, 60_000);
  const bidder = await openPageAs("user-rival");
  const visitor = await openPageAs("user-bidder");
  await bidder.goto(`/auctions/${EXTENDABLE_ID}`);
  await visitor.goto(`/auctions/${EXTENDABLE_ID}`);
  await expect(visitor.getByText("延長した回数：0回")).toBeVisible();

  await placeBid(bidder, { price: "100" });

  await expect(visitor.getByText("延長した回数：1回")).toBeVisible();
});
