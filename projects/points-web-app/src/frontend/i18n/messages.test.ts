import { describe, expect, it } from "vite-plus/test";

import { MESSAGES } from "./messages";

/**
 * 辞書の文言を、キーの経路とともにすべて取り出す。
 */
function collectTexts(value: unknown, path: string): [string, unknown][] {
  if (typeof value !== "object" || value === null) return [[path, value]];
  return Object.entries(value).flatMap(([key, child]) => collectTexts(child, `${path}.${key}`));
}

/**
 * キーの過不足は`satisfies`の型検査で見つけるため、ここでは型で見つけられない空の文言を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 */
describe("日英の辞書", () => {
  it.each(Object.entries(MESSAGES))("%sの辞書に空の文言がない", (language, messages) => {
    const emptyPaths = collectTexts(messages, language)
      .filter(([, text]) => typeof text !== "string" || text.trim() === "")
      .map(([path]) => path);

    expect(emptyPaths).toEqual([]);
  });
});
