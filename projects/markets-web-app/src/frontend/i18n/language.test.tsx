import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { setLanguage, useLanguage } from "./language.ts";

function LanguageSwitch() {
  const language = useLanguage();
  return <button onClick={() => setLanguage(language === "ja" ? "en" : "ja")}>{language}</button>;
}

afterEach(() => vi.restoreAllMocks());

describe("表示言語", () => {
  it("切り替えると、画面・htmlのlang・保存値がそろう", async () => {
    render(<LanguageSwitch />);

    await userEvent.click(screen.getByRole("button", { name: "ja" }));

    screen.getByRole("button", { name: "en" });
    expect(document.documentElement.lang).toBe("en");
    expect(localStorage.getItem("freeism-language")).toBe("en");
  });

  it("保存できない場合も、画面の中では切り替えられる", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    render(<LanguageSwitch />);

    await userEvent.click(screen.getByRole("button", { name: "ja" }));

    screen.getByRole("button", { name: "en" });
  });
});
