import { expect, it } from "vite-plus/test";

import { calculateAverageRating } from "./average-rating.ts";

it.each([
  { totalRating: 5, reviewCount: 1, expected: 5 },
  { totalRating: 13, reviewCount: 3, expected: 4.3 },
  { totalRating: 14, reviewCount: 3, expected: 4.7 },
  // 4.25、4.35、1.15は、小数第2位の5を切り上げる。
  { totalRating: 17, reviewCount: 4, expected: 4.3 },
  { totalRating: 87, reviewCount: 20, expected: 4.4 },
  { totalRating: 23, reviewCount: 20, expected: 1.2 },
])("平均を「$expected」とする（星の合計：$totalRating、件数：$reviewCount）", (row) => {
  expect(calculateAverageRating(row)).toBe(row.expected);
});

it("評価がなければnullとする", () => {
  expect(calculateAverageRating({ totalRating: 0, reviewCount: 0 })).toBeNull();
});
