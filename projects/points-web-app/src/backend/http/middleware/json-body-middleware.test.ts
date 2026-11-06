import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import { amountTextSchema } from "../../../shared/schemas/common";
import { toFieldError } from "./json-body-middleware";

/**
 * スキーマで`value`を検証した最初の問題を、入力エラーの1件へ変換する。
 */
function fieldErrorOf(schema: v.GenericSchema, value: unknown) {
  const [issue] = v.safeParse(schema, value).issues ?? [];
  return toFieldError(issue!);
}

/**
 * Valibotの問題から、APIの入力エラーの1件への変換を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 * @see ./json-body-middleware.ts
 */
describe("toFieldError", () => {
  it("書式の誤りは、正規表現を含めず、文書の書式を案内する決まった説明文にする", () => {
    expect(fieldErrorOf(v.object({ amount: amountTextSchema }), { amount: "1e3" })).toEqual({
      field: "amount",
      code: "INVALID_AMOUNT",
      message: "Enter a value in the documented format.",
    });
  });

  it("件数などの上限の誤りは、上限を示す説明文にする", () => {
    expect(fieldErrorOf(v.pipe(v.string(), v.maxLength(3)), "abcd")).toEqual({
      code: "MAX_LENGTH",
      message: "Expected <=3.",
    });
  });
});
