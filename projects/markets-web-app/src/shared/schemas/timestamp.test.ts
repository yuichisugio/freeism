import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import { timestampInputSchema } from "./timestamp.ts";

describe("timestampInputSchema", () => {
  it.each([
    ["2026-07-11T21:00:00+09:00", "2026-07-11T12:00:00.000Z"],
    ["2028-02-29T23:30:00.5-01:00", "2028-03-01T00:30:00.500Z"],
  ])("時差を含む日時 %s を受け付ける", (input, expected) => {
    expect(v.parse(timestampInputSchema, input).toISOString()).toBe(expected);
  });

  it.each(["2026-02-29T00:00:00Z", "2026-07-11T21:00:00", "2026-07-11", "2026-13-01T00:00:00Z"])(
    "暦にない日と、時差か時刻のない日時 %s を拒否する",
    (input) => {
      expect(v.safeParse(timestampInputSchema, input).success).toBe(false);
    },
  );
});
