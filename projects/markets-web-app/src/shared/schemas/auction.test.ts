import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import {
  auctionQuantitySchema,
  extensionSecondsSchema,
  maxExtensionsSchema,
  quantitySchema,
  weightSchema,
} from "./auction.ts";

describe.each([
  { name: "希望数量", schema: quantitySchema, accepted: [1, 501], rejected: [0, -1, 1.5, "1"] },
  { name: "販売数量", schema: auctionQuantitySchema, accepted: [1, 500], rejected: [0, 501, 1.5] },
  {
    name: "重み",
    schema: weightSchema,
    accepted: [1, 9007199254740991],
    rejected: [0, 0.5, 9007199254740992],
  },
  {
    name: "終了延長の秒数",
    schema: extensionSecondsSchema,
    accepted: [1, 3600],
    rejected: [0, 3601, 1.5],
  },
  {
    name: "延長回数の上限",
    schema: maxExtensionsSchema,
    accepted: [1, 100],
    rejected: [0, 101, 1.5],
  },
])("$name", ({ schema, accepted, rejected }) => {
  it.each(accepted)("%s を受け付ける", (input) => {
    expect(v.is(schema, input)).toBe(true);
  });

  it.each(rejected)("%j を拒否する", (input) => {
    expect(v.is(schema, input)).toBe(false);
  });
});
