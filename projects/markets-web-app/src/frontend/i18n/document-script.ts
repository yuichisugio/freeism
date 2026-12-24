/**
 * 表示言語と配色を、`<html>`へ反映する。
 * hydrationの前に単独のスクリプトとして実行するため、外の変数を参照しない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 */
export function initializeDocument() {
  const root = document.documentElement;
  let savedLanguage: string | null = null;
  try {
    savedLanguage = localStorage.getItem("freeism-language");
  } catch {
    // 保存領域を使えないブラウザでは、優先言語から決める。
  }
  root.lang =
    [savedLanguage, ...navigator.languages.map((language) => language.slice(0, 2))].find(
      (language) => language === "ja" || language === "en",
    ) ?? "en";

  const darkScheme = matchMedia("(prefers-color-scheme: dark)");
  const applyColorScheme = () => {
    root.classList.toggle("dark", darkScheme.matches);
    root.dataset.theme = darkScheme.matches ? "dark" : "light";
  };
  applyColorScheme();
  darkScheme.addEventListener("change", applyColorScheme);
}

/** `<head>`に置くスクリプトの本文。内容は、ビルドごとに固定とする。 */
export const DOCUMENT_SCRIPT = `(${initializeDocument.toString()})()`;
