import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { initializeDocument } from "./document-script.ts";

const root = document.documentElement;

/** ブラウザの優先言語を置き換える。 */
function preferLanguages(...languages: string[]) {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
}

/** OSの配色の設定を置き換え、後から変えられるようにする。 */
function useColorScheme(isDark: boolean) {
  const media = Object.assign(new EventTarget(), { matches: isDark });
  vi.spyOn(window, "matchMedia").mockReturnValue(media as unknown as MediaQueryList);
  return (nextIsDark: boolean) => {
    media.matches = nextIsDark;
    media.dispatchEvent(new Event("change"));
  };
}

beforeEach(() => {
  useColorScheme(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  root.className = "";
  delete root.dataset.theme;
});

describe("initializeDocument", () => {
  it.each([
    { saved: "en", preferred: ["ja-JP"], expected: "en" },
    { saved: "ja", preferred: ["en-US"], expected: "ja" },
    { saved: "fr", preferred: ["ja-JP"], expected: "ja" },
    { saved: null, preferred: ["fr-FR", "ja-JP", "en-US"], expected: "ja" },
    { saved: null, preferred: ["en-GB", "ja"], expected: "en" },
    { saved: null, preferred: ["fr-FR"], expected: "en" },
  ])(
    "保存値「$saved」と優先言語「$preferred」では、表示言語を「$expected」にする",
    ({ saved, preferred, expected }) => {
      if (saved) localStorage.setItem("freeism-language", saved);
      preferLanguages(...preferred);

      initializeDocument();

      expect(root.lang).toBe(expected);
    },
  );

  it("保存領域を読めない場合は、ブラウザの優先言語にする", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    preferLanguages("en-US");

    initializeDocument();

    expect(root.lang).toBe("en");
  });

  it("OSの配色を反映し、設定の変更にも追従する", () => {
    const changeColorScheme = useColorScheme(true);

    initializeDocument();
    expect(root.classList.contains("dark")).toBe(true);
    expect(root.dataset.theme).toBe("dark");

    changeColorScheme(false);
    expect(root.classList.contains("dark")).toBe(false);
    expect(root.dataset.theme).toBe("light");
  });
});
