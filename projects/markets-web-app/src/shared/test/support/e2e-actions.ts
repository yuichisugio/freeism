import type { Locator, Page } from "@playwright/test";

import { expect } from "./e2e-test.ts";

/**
 * 複数のE2Eで使う、画面の操作と読み取り。
 * 要素は、利用者に見える名前で探す。
 */

/** 偽のGoogleの画面で本人を選んでログインする。`name`は、見本の利用者の表示名か「新しい本人」とする。 */
export async function chooseGoogleAccount(page: Page, name: string) {
  await page.getByRole("dialog").getByRole("button", { name: "Googleで続ける" }).click();
  await expect(page.getByRole("heading", { name: "偽のGoogle：本人を選ぶ" })).toBeVisible();
  await page.getByRole("link", { name, exact: true }).click();
}

/** ヘッダーのアカウントのメニューから、項目を選ぶ。 */
export async function chooseAccountMenuItem(page: Page, item: string | RegExp) {
  await page.getByRole("button", { name: /^アカウントのメニュー：/ }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

/** 項目と値の並びから、項目の値を探す。 */
export function getDetail(scope: Page | Locator, term: string): Locator {
  return scope
    .getByRole("term")
    .and(scope.getByText(term, { exact: true }))
    .locator("+ dd");
}

/** ホームを開き、評価軸「貢献」の残高を確かめる。 */
export async function expectContributionBalance(page: Page, balance: string) {
  await page.goto("/");
  const criterion = page.getByRole("listitem").filter({ hasText: "criterion-contribution" });
  await expect(criterion.getByText(balance, { exact: true })).toBeVisible();
}

/** 開いているオークションに入札する。空の`price`は、額を自動入札に任せる。 */
export async function placeBid(page: Page, { price, limit }: { price: string; limit?: string }) {
  const panel = page.getByRole("region", { name: "入札と購入" });
  await panel.getByRole("textbox", { name: "入札額（1個）" }).fill(price);
  if (limit) await panel.getByRole("textbox", { name: "自動入札の上限（任意）" }).fill(limit);
  await panel.getByRole("button", { name: "確認する" }).click();
  await panel.getByRole("button", { name: "入札を確定する" }).click();
  await expect(panel.getByText("入札しました。")).toBeVisible();
}

/** 日時の入力欄に書く、現在から`offset`ミリ秒後の現地時刻。時間帯は`playwright.config.ts`と合わせる。 */
export function toLocalInput(offset: number): string {
  return new Date(Date.now() + offset)
    .toLocaleString("sv-SE", {
      timeZone: "Asia/Tokyo",
      dateStyle: "short",
      timeStyle: "short",
    })
    .replace(" ", "T");
}

/**
 * 次の要求を本物のサーバーへ届け、応答だけを画面へ届けない。
 * 戻り値は、サーバーが受け付けたことを確かめる関数とする。
 */
export async function loseNextResponse(page: Page, path: string) {
  let status: number | undefined;
  await page.route(
    path,
    async (route) => {
      status = (await route.fetch()).status();
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  return () => status;
}
