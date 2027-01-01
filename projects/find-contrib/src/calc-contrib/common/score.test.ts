/** @see ./score.ts */
import { describe, expect, it } from "vite-plus/test";

import { degree, trimError } from "./score.ts";

describe("degree", () => {
  it("数が基準値と同じなら半分にし、0以下なら0にする", () => {
    expect([degree(0, 10), degree(-3, 5), degree(10, 10), degree(9, 3)]).toEqual([0, 0, 0.5, 0.75]);
  });
});

describe("trimError", () => {
  it("足し算の誤差を、小数第6位で丸めて落とす", () => {
    expect([trimError(0.1 + 0.2), trimError(12.3456789)]).toEqual([0.3, 12.345679]);
  });
});
