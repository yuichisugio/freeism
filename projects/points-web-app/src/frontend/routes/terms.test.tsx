import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { DOCUMENT_LAST_UPDATED } from "../content/documents";
import { renderRoute } from "../test/support/render-route";

/**
 * 利用規約とプライバシーポリシーの表示を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#利用規約
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#プライバシーポリシー
 * @see ./terms.tsx
 * @see ./privacy.tsx
 */
describe("利用規約とプライバシーポリシー", () => {
  it("利用規約は、条文の見出しに章のidを付け、UTCの最終更新日と正本の言語の案内を表示する", async () => {
    renderRoute("/terms");

    const main = await screen.findByRole("main");
    expect(within(main).getByRole("heading", { level: 1, name: "利用規約" })).toBeTruthy();
    expect(
      within(main).getByText(`最終更新日：${DOCUMENT_LAST_UPDATED.terms}（UTC）`),
    ).toBeTruthy();
    const firstArticle = within(main).getAllByRole("heading", { level: 2 })[0];
    expect([firstArticle?.textContent, firstArticle?.id]).toEqual(["第1条（適用）", "section-1"]);
    expect(main.textContent).toContain("日本語を正本");
  });

  it("英語の利用規約は、日本語と同じ見出しのidで英語の本文を表示する", async () => {
    renderRoute("/terms", { language: "en" });

    const main = await screen.findByRole("main");
    expect(within(main).getByRole("heading", { level: 1, name: "Terms of Service" })).toBeTruthy();
    const firstArticle = within(main).getAllByRole("heading", { level: 2 })[0];
    expect([firstArticle?.textContent, firstArticle?.id]).toEqual([
      "Article 1 (Application)",
      "section-1",
    ]);
  });

  it("プライバシーポリシーは、個人情報を含む問い合わせのメール窓口と、ブラウザに保存する情報を表示する", async () => {
    renderRoute("/privacy");

    const main = await screen.findByRole("main");
    expect(
      within(main).getByRole("heading", { level: 1, name: "プライバシーポリシー" }),
    ).toBeTruthy();
    expect(
      within(main)
        .getAllByRole("link", { name: "privacy@example.invalid" })[0]
        ?.getAttribute("href"),
    ).toBe("mailto:privacy@example.invalid");
    expect(main.textContent).toContain("freeism-incomplete-operations");
  });
});
