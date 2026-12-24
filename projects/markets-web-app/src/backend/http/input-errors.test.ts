import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import { amountSchema } from "../../shared/schemas/amount.ts";
import { toInputErrors } from "./input-errors.ts";

const requestSchema = v.object({
  title: v.pipe(v.string(), v.minLength(1), v.maxCodePoints(5)),
  quantity: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(500))),
  price: v.optional(amountSchema),
  startsAt: v.optional(v.pipe(v.string(), v.isoTimestamp())),
  packages: v.optional(
    v.pipe(
      v.array(v.object({ id: v.string() })),
      v.maxLength(2),
      v.check(
        (packages) => new Set(packages.map(({ id }) => id)).size === packages.length,
        "DUPLICATED",
      ),
    ),
  ),
});

describe("toInputErrors", () => {
  it.each([
    ["必須の項目がない", {}, "title", "REQUIRED"],
    ["型が違う", { title: 1 }, "title", "INVALID_TYPE"],
    ["nullを送った", { title: null }, "title", "INVALID_TYPE"],
    ["空文字", { title: "" }, "title", "INVALID_LENGTH"],
    ["文字数が多い", { title: "あいうえおか" }, "title", "INVALID_LENGTH"],
    ["整数ではない", { title: "a", quantity: 1.5 }, "quantity", "INVALID_TYPE"],
    ["安全な整数を超える", { title: "a", quantity: 2 ** 53 }, "quantity", "OUT_OF_RANGE"],
    ["範囲より小さい", { title: "a", quantity: 0 }, "quantity", "OUT_OF_RANGE"],
    ["金額の書式が違う", { title: "a", price: "1e3" }, "price", "INVALID_AMOUNT"],
    ["日時の書式が違う", { title: "a", startsAt: "明日" }, "startsAt", "INVALID_FORMAT"],
    [
      "件数が多い",
      { title: "a", packages: [{ id: "1" }, { id: "2" }, { id: "3" }] },
      "packages",
      "INVALID_LENGTH",
    ],
    [
      "入れ子の項目がない",
      { title: "a", packages: [{ id: "1" }, {}] },
      "packages.1.id",
      "REQUIRED",
    ],
    [
      "検証の定義がコードを指定した",
      { title: "a", packages: [{ id: "1" }, { id: "1" }] },
      "packages",
      "DUPLICATED",
    ],
  ])("%s場合は、項目名と%s", (_case, input, field, code) => {
    const { issues } = v.safeParse(requestSchema, input);
    expect(toInputErrors(issues!)).toContainEqual({ field, code, message: expect.any(String) });
  });

  it("書式の誤りの説明に、正規表現を含めない", () => {
    const { issues } = v.safeParse(amountSchema, "1e3");
    expect(toInputErrors(issues!)).toEqual([
      { code: "INVALID_AMOUNT", message: "Enter a value in the documented format." },
    ]);
  });
});
