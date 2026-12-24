import { describe, expect, it } from "vite-plus/test";

import { toPage } from "./pagination.ts";

describe("toPage", () => {
  it.each([
    [20, 20, false],
    [21, 20, true],
  ])("%i件を取り出したら、%i件を返し、次のページの有無は%sになる", (rows, items, hasNext) => {
    const page = toPage(Array.from({ length: rows }).fill("行"), 1);

    expect(page.items).toHaveLength(items);
    expect(page.hasNext).toBe(hasNext);
  });
});
