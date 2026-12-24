import { useSyncExternalStore } from "react";

/**
 * 画面の表示言語。
 */
export type Language = "ja" | "en";

/**
 * 選んだ言語を保存する`localStorage`のキー。
 * 同じオリジンのPoints全画面で共有する。
 */
export const LANGUAGE_STORAGE_KEY = "freeism-language";

/**
 * 静的生成するHTMLの言語。
 * hydrationではこの言語で描画を始め、その後に`<html lang>`の初期言語へ切り替える。
 */
const STATIC_RENDER_LANGUAGE: Language = "ja";

/**
 * 描画前に初期言語を決め、`<html lang>`へ反映するスクリプト。
 * 保存済みの有効な選択、`navigator.languages`で最初に現れる日本語・英語、英語の順で決める。
 * 保存領域を使えない場合も、ブラウザの優先言語から決める。
 * 画面はこの`<html lang>`を表示言語として読む。
 * @see ../routes/__root.tsx
 * @see ./language.test.tsx
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 */
export const languageInitScript = `(() => {
  let language = null;
  try {
    language = localStorage.getItem(${JSON.stringify(LANGUAGE_STORAGE_KEY)});
  } catch {}
  if (language !== "ja" && language !== "en") {
    language = navigator.languages
      .map((tag) => tag.toLowerCase().split("-")[0])
      .find((primary) => primary === "ja" || primary === "en") ?? "en";
  }
  document.documentElement.lang = language;
})()`;

// --------------------------------------------------

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * `<html lang>`を正として、現在の表示言語を読む。
 * Reactの描画の外で、Better Authへ送る要求の`Accept-Language`にも使う。
 */
export function readLanguage(): Language {
  return document.documentElement.lang === "ja" ? "ja" : "en";
}

/**
 * 現在の表示言語を返す。
 * 静的生成とhydrationでは`STATIC_RENDER_LANGUAGE`で描画する。
 */
export function useLanguage(): Language {
  return useSyncExternalStore(subscribe, readLanguage, () => STATIC_RENDER_LANGUAGE);
}

/**
 * 切り替え先の表示言語を返す。
 */
export function useOtherLanguage(): Language {
  return useLanguage() === "ja" ? "en" : "ja";
}

/**
 * 表示言語を切り替え、`<html lang>`へ反映して保存する。
 * 保存できない環境でも、画面内では切り替える。
 * 入力内容や検索条件は各画面の状態に残り、切替では消さない。
 * @see ../routes/__root.test.tsx
 */
export function changeLanguage(language: Language): void {
  document.documentElement.lang = language;
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // プライベートモードの制限などで保存できない場合は、次回はブラウザの優先言語から決める。
  }
  for (const listener of listeners) listener();
}
