import { describe, expect, it } from "vite-plus/test";

import { formatMessage, MESSAGES } from "./messages";

/**
 * 辞書の文言を、キーの経路とともにすべて取り出す。
 */
function collectTexts(value: unknown, path: string): [string, unknown][] {
  if (typeof value !== "object" || value === null) return [[path, value]];
  return Object.entries(value).flatMap(([key, child]) => collectTexts(child, `${path}.${key}`));
}

/**
 * 文言が置き換える値の名前を、並べ替えて返す。
 */
function placeholdersOf(text: unknown): string[] {
  return [...String(text).matchAll(/\{(\w+)\}/g)].map(([, name]) => name!).toSorted();
}

/**
 * キーの過不足は`satisfies`の型検査で見つけるため、ここでは型で見つけられない内容を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 */
describe("日英の辞書", () => {
  it.each(Object.entries(MESSAGES))("%sの辞書に空の文言がない", (language, messages) => {
    const emptyPaths = collectTexts(messages, language)
      .filter(([, text]) => typeof text !== "string" || text.trim() === "")
      .map(([path]) => path);

    expect(emptyPaths).toEqual([]);
  });

  it("日英で、同じ文言が置き換える値の名前がそろう", () => {
    const japanese = new Map(collectTexts(MESSAGES.ja, ""));
    const mismatches = collectTexts(MESSAGES.en, "").filter(
      ([path, text]) => placeholdersOf(text).join() !== placeholdersOf(japanese.get(path)).join(),
    );

    expect(mismatches).toEqual([]);
  });
});

describe("文言の値の置き換え", () => {
  it("{名前}を同じ名前の値に置き換え、値のない名前は残す", () => {
    expect(formatMessage("{row}行目の{field}、{unknown}", { row: 2, field: "amount" })).toBe(
      "2行目のamount、{unknown}",
    );
  });
});
