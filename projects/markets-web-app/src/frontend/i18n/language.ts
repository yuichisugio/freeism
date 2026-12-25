import { useSyncExternalStore } from "react";

/**
 * 表示言語。
 * 値は`<html lang>`に置き、hydrationの前に実行するスクリプトが初期値を決める。
 * @see ./document-script.ts
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 */
export type Language = "ja" | "en";

const listeners = new Set<() => void>();

export function readLanguage(): Language {
  return document.documentElement.lang as Language;
}

/** 表示言語を切り替えて、このブラウザに保存する。 */
export function setLanguage(language: Language) {
  document.documentElement.lang = language;
  try {
    localStorage.setItem("freeism-language", language);
  } catch {
    // 保存できないブラウザでも、画面の中では切り替える。
  }
  for (const notify of listeners) notify();
}

/** 静的生成とhydrationでは、生成時の言語の日本語とする。 */
export function useLanguage(): Language {
  return useSyncExternalStore(subscribe, readLanguage, () => "ja");
}

/** 機能ごとの日英の辞書から、表示言語の訳を選ぶ。 */
export function useMessages<Messages>(dictionary: Record<Language, Messages>): Messages {
  return dictionary[useLanguage()];
}

// --------------------------------------------------

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
