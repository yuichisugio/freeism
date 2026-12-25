import { expect, it } from "vite-plus/test";

/** `messages/`に置いた、すべての機能の辞書。 */
const dictionaries = import.meta.glob("./messages/*.ts", { eager: true });

/** 辞書の中の、空白だけの訳の場所を集める。 */
function findBlankMessages(value: unknown, path: string): string[] {
  if (typeof value === "string") return value.trim() === "" ? [path] : [];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) =>
    findBlankMessages(child, `${path}.${key}`),
  );
}

it("すべての辞書に、空の訳がない", () => {
  expect(Object.keys(dictionaries)).not.toHaveLength(0);
  expect(findBlankMessages(dictionaries, "messages")).toEqual([]);
});
