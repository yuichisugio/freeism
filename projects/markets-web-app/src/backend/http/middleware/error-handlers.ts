import type { ErrorHandler, NotFoundHandler } from "hono";
import { HTTPException } from "hono/http-exception";

import { UseCaseError } from "../../usecases/use-case-error.ts";
import type { AppEnv } from "../app-env.ts";
import { describeInputError } from "../input-errors.ts";
import { ApiError, problemResponse } from "../problem-details.ts";

/**
 * 応答を始める前の例外を、Problem Detailsへ変換する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
export const handleError: ErrorHandler<AppEnv> = (error, c) => {
  if (error instanceof ApiError) return problemResponse(c, error.code, error.options);
  if (error instanceof UseCaseError) {
    const { errors, ...details } = error.details;
    return problemResponse(c, error.code, {
      ...details,
      ...(errors && { errors: errors.map(describeInputError) }),
    });
  }
  if (error instanceof HTTPException) {
    // `csrf()`による要求元の拒否。
    if (error.status === 403) return problemResponse(c, "REQUEST_ORIGIN_REJECTED");
    // `validator()`による本文の構文の誤り。
    if (error.status === 400) return problemResponse(c, "MALFORMED_REQUEST");
    return error.getResponse();
  }
  return problemResponse(c, "INTERNAL_ERROR");
};

/** 登録のない経路に、Problem Detailsの404を返す。 */
export const handleNotFound: NotFoundHandler<AppEnv> = (c) =>
  problemResponse(c, "RESOURCE_NOT_FOUND");
