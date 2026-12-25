import {
  chooseGoogleAccount,
  expectContributionBalance,
  getDetail,
  placeBid,
  toLocalInput,
} from "../support/e2e-actions.ts";
import { expect, test } from "../support/e2e-test.ts";

const DAY = 24 * 60 * 60 * 1_000;
const TITLE = "手編みのマフラー";
const SELLER = "編みもの工房";

test("初回登録と出品から、入札・精算・落札証明・相互評価まで進む", async ({
  page,
  openPageAs,
  endAuction,
}) => {
  await test.step("出品の画面から初回登録し、表示名を決めて元の画面へ戻る", async () => {
    await page.goto("/auctions/new");
    await page.getByRole("main").getByRole("button", { name: "ログイン" }).click();
    await chooseGoogleAccount(page, "新しい本人");

    await expect(page.getByText("登録が完了しました")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "表示名" })).toHaveValue("仮ユーザー");
    await page.getByRole("textbox", { name: "表示名" }).fill(SELLER);
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("保存しました。")).toBeVisible();
    await page.getByRole("link", { name: "見ていた画面に戻る" }).click();
  });

  await test.step("Pointsと連携して、出品の画面へ戻る", async () => {
    await page.getByRole("link", { name: "Pointsと連携する" }).click();
    await page.getByRole("button", { name: "Pointsへ進む" }).click();
    await page.getByRole("link", { name: "未連携・残高が多い", exact: true }).click();
    await expect(page.getByText("Pointsと連携しました。")).toBeVisible();
    await page.getByRole("link", { name: "見ていた画面に戻る" }).click();
  });

  await test.step("出品する", async () => {
    await page.getByRole("textbox", { name: "商品名" }).fill(TITLE);
    await page.getByRole("searchbox", { name: "評価軸・パッケージの検索語" }).fill("貢献");
    await page.getByRole("button", { name: "検索", exact: true }).click();
    await page.getByRole("button", { name: "貢献を追加" }).click();
    await page.getByRole("textbox", { name: "販売数量" }).fill("1");
    await page.getByLabel("開始", { exact: true }).fill(toLocalInput(0));
    await page.getByLabel("終了", { exact: true }).fill(toLocalInput(DAY));
    await page.getByRole("button", { name: "確認する" }).click();
    await expect(page.getByRole("heading", { name: "内容の確認" })).toBeVisible();
    await page.getByRole("button", { name: "出品する", exact: true }).click();
    await expect(page.getByText("1件を出品しました。")).toBeVisible();
    await page.getByRole("link", { name: TITLE }).click();
    await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
  });

  const auctionPath = new URL(page.url()).pathname;
  const bidder = await openPageAs("user-bidder");
  const rival = await openPageAs("user-rival");
  await bidder.goto(auctionPath);
  await rival.goto(auctionPath);

  await test.step("入札すると、ほかの利用者の画面にも届く", async () => {
    await placeBid(bidder, { price: "10" });
    await expect(getDetail(bidder, "割当")).toHaveText("1個");
    for (const watcher of [page, rival])
      await expect(getDetail(watcher, "現在価格（1個）")).toHaveText("10");
  });

  await test.step("さらに高い入札で、暫定の落札者が入れ替わる", async () => {
    await placeBid(rival, { price: "20" });
    await expect(getDetail(rival, "割当")).toHaveText("1個");
    await expect(getDetail(bidder, "割当")).toHaveText("0個");
  });

  await test.step("上限を決めると、自動入札が抜き返す", async () => {
    await placeBid(bidder, { price: "", limit: "50" });
    await expect(getDetail(bidder, "割当")).toHaveText("1個");
    await placeBid(rival, { price: "30" });
    for (const watcher of [page, bidder, rival])
      await expect(getDetail(watcher, "現在価格（1個）")).toHaveText("31");
    await expect(getDetail(rival, "割当")).toHaveText("0個");
  });

  await test.step("終了すると、開いている画面が変わり、精算が確定する", async () => {
    await endAuction(auctionPath.split("/").at(-1)!);
    for (const watcher of [page, bidder, rival])
      await expect(watcher.getByText("このオークションは終了しました。")).toBeVisible();
    await page.getByRole("link", { name: "決済履歴を見る" }).click();
    await page.getByRole("link", { name: TITLE }).click();
    await expect(page.getByText("確定", { exact: true })).toBeVisible();
  });

  await test.step("落札者へ通知が届き、残高から1回だけ引かれている", async () => {
    await rival.goto("/notifications");
    await expect(
      rival.getByRole("link", { name: `「${TITLE}」を落札できませんでした` }),
    ).toBeVisible();
    await expectContributionBalance(bidder, "99,969");
    await bidder.goto("/notifications");
    await bidder.getByRole("link", { name: `「${TITLE}」を落札しました` }).click();
    await bidder.getByRole("link", { name: "落札証明を見る" }).click();
  });

  await test.step("落札証明の検証用URLを発行すると、出品者の本人にだけ自分の出品だと示す", async () => {
    await bidder.getByRole("button", { name: "検証用URLを発行" }).click();
    const verificationUrl = bidder.getByText(/\/claims\/verify\?token=/);
    await expect(verificationUrl).toBeVisible();
    const url = (await verificationUrl.textContent())!;
    await rival.goto(url);
    await expect(rival.getByText("あなたの出品ではありません")).toBeVisible();
    await page.goto(url);
    await expect(page.getByText("この証明コードは有効です。")).toBeVisible();
    await expect(page.getByText("あなたの出品です。")).toBeVisible();
  });

  await test.step("落札者と出品者が、互いに評価する", async () => {
    await page.goto("/notifications");
    await page.getByRole("link", { name: `「${TITLE}」の精算が確定しました` }).click();
    await page.getByRole("link", { name: "精算を見る" }).click();
    await page.waitForURL("/settlements/*");
    await bidder.goto(page.url());
    for (const [reviewer, target, comment] of [
      [bidder, SELLER, "丁寧な作品でした"],
      [page, "山田太郎", "すばやい対応でした"],
    ] as const) {
      const form = reviewer.getByRole("form", { name: `${target}を評価する` });
      await form.getByRole("radio", { name: "星5" }).check({ force: true });
      await form.getByRole("textbox", { name: "コメント（任意）" }).fill(comment);
      await form.getByRole("button", { name: "評価を保存" }).click();
      await expect(reviewer.getByText("評価を保存しました。")).toBeVisible();
    }
  });

  await test.step("受けた評価が、公開プロフィールに載る", async () => {
    await bidder.getByRole("link", { name: SELLER }).first().click();
    await expect(bidder.getByRole("heading", { level: 1, name: SELLER })).toBeVisible();
    await expect(bidder.getByText("丁寧な作品でした")).toBeVisible();
    await expect(bidder.getByRole("main")).toContainText("5.0");
  });
});
