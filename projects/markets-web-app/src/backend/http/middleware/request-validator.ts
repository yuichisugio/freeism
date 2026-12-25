import { validator } from "hono-openapi";
import type * as v from "valibot";

import { toInputErrors } from "../input-errors.ts";
import { REQUEST_CONVERSION } from "../openapi.ts";
import { ApiError } from "../problem-details.ts";

/**
 * 要求の本文をValibotの定義で検証し、同じ定義をOpenAPIの文書へ出す。
 * JSON本文は`json`、multipart本文は`form`を指定し、検証済みの値を`c.req.valid()`で受け取る。
 * 使う経路は、`describeRoute()`の`responses`に`documentProblems("VALIDATION_FAILED")`を書く。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#httpメソッドと入力
 */
export function requestValidator<
  Target extends "json" | "form",
  Schema extends v.GenericSchema | v.GenericSchemaAsync,
>(target: Target, schema: Schema) {
  return validator(
    target,
    schema,
    (result) => {
      if (result.success) return;
      const issues = result.error as readonly v.BaseIssue<unknown>[];
      if (issues.some(({ type }) => type === "max_size")) {
        throw new ApiError("REQUEST_BODY_TOO_LARGE");
      }
      throw new ApiError("VALIDATION_FAILED", { errors: toInputErrors(issues) });
    },
    {
      options: REQUEST_CONVERSION as Record<string, unknown>,
      ...(target === "form" && { media: "multipart/form-data" }),
    },
  );
}
