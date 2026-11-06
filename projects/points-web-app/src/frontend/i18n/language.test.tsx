import { act } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { runInlineScript } from "../test/support/run-inline-script";
import { LANGUAGE_STORAGE_KEY, languageInitScript, useLanguage } from "./language";

function runLanguageInitScript() {
  runInlineScript(languageInitScript);
}

/**
 * ブラウザの優先言語を置き換える。
 */
function stubBrowserLanguages(languages: string[]) {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
}

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 */
describe("描画前の初期言語の判定", () => {
  it("保存済みの有効な言語を、ブラウザの優先言語より優先する", () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, "en");
    stubBrowserLanguages(["ja-JP"]);

    runLanguageInitScript();

    expect(document.documentElement.lang).toBe("en");
  });

  it("保存値が不正なら、ブラウザの優先言語から決める", () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, "fr");
    stubBrowserLanguages(["ja"]);

    runLanguageInitScript();

    expect(document.documentElement.lang).toBe("ja");
  });

  it("保存領域を使えなければ、ブラウザの優先言語から決める", () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, "en");
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new DOMException("denied", "SecurityError");
      },
    });
    stubBrowserLanguages(["ja-JP"]);

    runLanguageInitScript();

    expect(document.documentElement.lang).toBe("ja");
  });

  it("地域付きの言語も対応する言語として扱い、最初に現れた日本語・英語を使う", () => {
    stubBrowserLanguages(["fr-FR", "en-US", "ja-JP"]);

    runLanguageInitScript();

    expect(document.documentElement.lang).toBe("en");
  });

  it("日本語・英語がブラウザの優先言語になければ、英語にする", () => {
    stubBrowserLanguages(["fr-FR", "de"]);
    document.documentElement.lang = "ja";

    runLanguageInitScript();

    expect(document.documentElement.lang).toBe("en");
  });
});

// --------------------------------------------------

/**
 * 現在の表示言語をそのまま表示する。
 */
function LanguageProbe() {
  return <p>{useLanguage()}</p>;
}

/**
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 */
describe("静的生成とhydrationの表示言語", () => {
  it("静的生成では日本語で描画し、hydrationの後に<html lang>の初期言語へ切り替える", async () => {
    document.documentElement.lang = "en";
    const container = document.createElement("div");
    container.innerHTML = renderToString(<LanguageProbe />);
    document.body.appendChild(container);
    expect(container.textContent).toBe("ja");

    // hydrationの最初の描画が静的生成のHTMLと食い違うと、Reactは回復可能なエラーとして報告する。
    const onRecoverableError = vi.fn();
    const root = await act(async () =>
      hydrateRoot(container, <LanguageProbe />, { onRecoverableError }),
    );

    expect(container.textContent).toBe("en");
    expect(onRecoverableError).not.toHaveBeenCalled();
    act(() => root.unmount());
    container.remove();
  });
});
