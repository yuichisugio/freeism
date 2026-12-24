import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import { amountSchema, priceTickCountSchema } from "./amount.ts";

describe("amountSchema", () => {
  it.each([
    "0",
    "1",
    "0.5",
    "1.25",
    "1234.5000",
    "0.0001",
    "-0",
    "-0.0000",
    "900719925474.0991",
    "999999999999999999999999999999.9999",
  ])("%s を受け付ける", (input) => {
    expect(v.is(amountSchema, input)).toBe(true);
  });

  it.each([
    "",
    "01",
    ".5",
    "1.",
    "+1",
    "-1.25",
    "-0.0001",
    "1,000",
    "１",
    "1e3",
    "1.00000",
    "−0",
    " 1",
    "1 ",
    "1\n",
    "NaN",
    "Infinity",
    "1000000000000000000000000000000",
  ])("%j を拒否する", (input) => {
    expect(v.is(amountSchema, input)).toBe(false);
  });

  it("JSONの数値型を拒否する", () => {
    expect(v.is(amountSchema, 1.25)).toBe(false);
  });
});

describe("priceTickCountSchema", () => {
  it.each(["0", "15", "90071992547409920000"])("%s を受け付ける", (input) => {
    expect(v.is(priceTickCountSchema, input)).toBe(true);
  });

  it.each(["", "01", "-1", "-0", "1.0", "1e3", " 1"])("%j を拒否する", (input) => {
    expect(v.is(priceTickCountSchema, input)).toBe(false);
  });
});
