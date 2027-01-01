import { describe, expect, it } from "vite-plus/test";

import { FREEISM_SITES } from "./sites";

describe("FREEISM_SITES", () => {
  it("exposes the five independent Freeism destinations over HTTPS", () => {
    expect(FREEISM_SITES.map(({ url }) => url)).toEqual([
      "https://docs.freeism.app/",
      "https://contrib.freeism.app/",
      "https://points.freeism.app/",
      "https://markets.freeism.app/",
      "https://accounts.freeism.app/",
    ]);
  });
});
