import { act, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { LANGUAGE_STORAGE_KEY, changeLanguage } from "../i18n/language";
import { renderRoute } from "../test/support/render-route";

/**
 * 全画面に共通する枠の表示言語と、存在しないURLの表示を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 */
describe("全画面に共通する枠", () => {
  it("初期言語で表示する", async () => {
    renderRoute("/terms", { language: "en" });

    expect(await screen.findByRole("heading", { level: 1, name: "Terms of Service" })).toBeTruthy();
  });

  it("言語を切り替えると、表示と<html lang>を切り替え、選んだ言語を保存する", async () => {
    renderRoute("/terms", { language: "ja" });
    await screen.findByRole("heading", { level: 1, name: "利用規約" });

    act(() => changeLanguage("en"));

    expect(screen.getByRole("heading", { level: 1, name: "Terms of Service" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe("en");
  });

  it("保存領域を使えなくても、画面内では言語を切り替える", async () => {
    renderRoute("/terms", { language: "ja" });
    await screen.findByRole("heading", { level: 1, name: "利用規約" });
    const setItem = vi.fn(() => {
      throw new DOMException("denied", "QuotaExceededError");
    });
    vi.stubGlobal("localStorage", { setItem });

    act(() => changeLanguage("en"));

    expect(setItem).toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 1, name: "Terms of Service" })).toBeTruthy();
  });

  it("存在しないURLでは、ページが見つからないことを表示する", async () => {
    renderRoute("/no-such-page");

    expect(
      await screen.findByRole("heading", { level: 1, name: "ページが見つかりません" }),
    ).toBeTruthy();
  });
});
