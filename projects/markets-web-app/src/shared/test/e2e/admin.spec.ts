import { chooseGoogleAccount } from "../support/e2e-actions.ts";
import { expect, test } from "../support/e2e-test.ts";

const ANNOUNCEMENT = { title: "定期メンテナンス", body: "明日の3時から、30分ほど止まります。" };
const AUCTION_TITLE = "手作りの棚（入札・自動入札・即決・延長あり）";

test("管理者が、お知らせの送信・ログインの停止と再開・出品の取消を行う", async ({
  page,
  signInAs,
  openPageAs,
}) => {
  await signInAs("user-admin");
  const member = await openPageAs("user-rival");

  await test.step("管理者でない利用者は、管理の画面を使えない", async () => {
    for (const path of ["/admin/users", "/admin/announcements"]) {
      await member.goto(path);
      await expect(member.getByText("この画面を使う権限がありません。")).toBeVisible();
    }
  });

  await test.step("お知らせを送ると、利用者の通知に届く", async () => {
    await page.goto("/admin/announcements");
    const japanese = page.getByRole("group", { name: "日本語" });
    await japanese.getByRole("textbox", { name: "タイトル" }).fill(ANNOUNCEMENT.title);
    await japanese.getByRole("textbox", { name: "本文" }).fill(ANNOUNCEMENT.body);
    await page.getByRole("button", { name: "確認する" }).click();
    await page.getByRole("button", { name: "全員に送信する" }).click();
    await expect(page.getByText(/^[\d,]+人に送信しました。$/)).toBeVisible();

    await member.goto("/notifications");
    await member.getByRole("link", { name: ANNOUNCEMENT.title }).click();
    await expect(member.getByText(ANNOUNCEMENT.body)).toBeVisible();
  });

  await test.step("ログインを停止すると、その場でログアウトし、ログインできなくなる", async () => {
    await page.goto("/admin/users");
    await page.getByRole("textbox", { name: "利用者ID" }).fill("user-rival");
    await page.getByRole("button", { name: "表示", exact: true }).click();
    await page
      .getByRole("region", { name: "利用者の検索結果" })
      .getByRole("button", { name: "ログインを停止する" })
      .click();
    const dialog = page.getByRole("alertdialog", { name: "ログインを停止しますか？" });
    await dialog.getByRole("textbox", { name: "停止の理由（任意）" }).fill("規約違反の確認");
    await dialog.getByRole("button", { name: "ログインを停止する" }).click();
    await expect(
      page.getByText("「Alexandra Montgomery」のログインを停止しました。"),
    ).toBeVisible();

    await member.goto("/");
    await member.getByRole("banner").getByRole("button", { name: "ログイン" }).click();
    await chooseGoogleAccount(member, "Alexandra Montgomery");
    await expect(member.getByText(/^このアカウントは、ログインが停止されています。/)).toBeVisible();
  });

  await test.step("再開すると、再びログインできる", async () => {
    await page.getByRole("tab", { name: "停止中の利用者" }).click();
    await page
      .getByRole("list", { name: "停止中の利用者" })
      .getByRole("listitem")
      .filter({ hasText: "user-rival" })
      .getByRole("button", { name: "ログインを再開する" })
      .click();
    await page
      .getByRole("alertdialog", { name: "ログインを再開しますか？" })
      .getByRole("button", { name: "ログインを再開する" })
      .click();
    await expect(
      page.getByText("「Alexandra Montgomery」のログインを再開しました。"),
    ).toBeVisible();

    await member.getByRole("link", { name: "ホームへ戻る" }).click();
    await member.getByRole("banner").getByRole("button", { name: "ログイン" }).click();
    await chooseGoogleAccount(member, "Alexandra Montgomery");
    await expect(
      member.getByRole("button", { name: "アカウントのメニュー：Alexandra Montgomery" }),
    ).toBeVisible();
  });

  await test.step("入札のある開催中の出品を取り消すと、入札者へ通知する", async () => {
    await page.goto("/auctions/auction-open");
    await page.getByRole("button", { name: "運営として取り消す" }).click();
    await page
      .getByRole("alertdialog", { name: `「${AUCTION_TITLE}」の出品を取り消しますか？` })
      .getByRole("button", { name: "出品を取り消す" })
      .click();
    await expect(page.getByText("この出品は取り消されました。")).toBeVisible();

    await member.goto("/notifications");
    await expect(
      member.getByRole("link", { name: `運営が「${AUCTION_TITLE}」を取り消しました` }),
    ).toBeVisible();
  });
});
