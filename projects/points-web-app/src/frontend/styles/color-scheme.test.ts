import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { runInlineScript } from "../test/support/run-inline-script";
import { colorSchemeInitScript } from "./color-scheme";

/**
 * OSの配色の設定を置き換え、設定を変える操作を返す。
 */
function stubColorScheme(prefersDark: boolean) {
  const mediaQueryList = Object.assign(new EventTarget(), { matches: prefersDark });
  vi.spyOn(window, "matchMedia").mockReturnValue(mediaQueryList as unknown as MediaQueryList);
  return (nextPrefersDark: boolean) => {
    mediaQueryList.matches = nextPrefersDark;
    mediaQueryList.dispatchEvent(new Event("change"));
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 */
describe("OSの設定に従う配色", () => {
  it("OSがダークなら、描画前にダークを反映する", () => {
    stubColorScheme(true);

    runInlineScript(colorSchemeInitScript);

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("OSの設定を変えると、再読み込みせずに配色を切り替える", () => {
    const changeColorScheme = stubColorScheme(false);
    runInlineScript(colorSchemeInitScript);
    expect(document.documentElement.dataset.theme).toBe("light");

    changeColorScheme(true);
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    changeColorScheme(false);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});
