import * as v from "valibot";

/** 応答の金額と最小単位を表す十進数文字列。 */
export const decimalSchema = v.pipe(
  v.string(),
  v.metadata({
    ref: "Decimal",
    description: "Decimal string with up to 4 fractional digits.",
    examples: ["1234.5"],
  }),
);

/** 応答の時刻を表す、UTCのRFC 3339形式の文字列。 */
export const timestampSchema = v.pipe(
  v.string(),
  v.isoTimestamp(),
  v.examples(["2026-07-11T12:00:00.000Z"]),
);
