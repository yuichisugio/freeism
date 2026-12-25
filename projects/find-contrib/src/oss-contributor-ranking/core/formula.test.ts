import { describe, expect, it } from "vite-plus/test";

import { languageBudgets } from "./formula.ts";
import { formula } from "./testing.ts";

describe("languageBudgets", () => {
  it("仕様の表と同じ点を言語に配る", () => {
    const rounded = [...languageBudgets(formula)].map(([id, points]) => [id, Math.round(points)]);

    expect(rounded).toEqual([
      ["javascript", 20630],
      ["python", 21348],
      ["java", 12385],
      ["dotnet", 8722],
      ["php", 7849],
      ["go", 8743],
      ["rust", 7761],
      ["ruby", 5827],
      ["dart", 4435],
      ["elixir", 2299],
    ]);
  });

  it("配分の合計は総額と一致する", () => {
    const sum = [...languageBudgets(formula).values()].reduce((a, b) => a + b, 0);

    expect(sum).toBeCloseTo(100_000, 6);
  });
});
