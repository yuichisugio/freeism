import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";

import { searchBodySchema, type SearchResultItem } from "../../../shared/contracts/search";
import { searchRequestSchema } from "../../../shared/schemas/search";
import type { SearchRepository } from "../../usecases/ports/search-repository";
import { searchItems } from "../../usecases/search/search-items";
import type { V1Env } from "../api-env";
import { optionalReadScope } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { problemResponses, requestValidator } from "../openapi";
import { pageResponse } from "../success-response";

/**
 * 検索の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 */
export interface SearchRouteDependencies {
  createSearchRepository: (env: Env) => SearchRepository;
}

/**
 * 利用者・評価軸・パッケージの検索の経路を作る。
 * 任意の本人認証とし、本人には編集できる項目を示す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検索api
 * @see ./search-routes.worker.test.ts
 */
export function createSearchRoutes({ createSearchRepository }: SearchRouteDependencies) {
  return new Hono<V1Env>().query(
    "/search",
    describeRoute({
      operationId: "search",
      summary: "Search evaluation criteria, point packages, and users",
      responses: {
        200: {
          description: "A page of the search results",
          content: { "application/json": { schema: resolver(searchBodySchema) } },
        },
        ...problemResponses({
          400: "Malformed request",
          401: "Invalid access token",
          413: "Request body too large",
          415: "Content type unsupported",
          422: "Validation failed",
          429: "Rate limited",
        }),
      },
    }),
    optionalReadScope,
    jsonBody(),
    requestValidator("json", searchRequestSchema, validationHook),
    async (c) => {
      const request = c.req.valid("json");
      const { items, hasNext } = await searchItems(createSearchRepository(c.env), {
        request,
        viewerId: c.var.sessionUser?.id ?? null,
      });
      return pageResponse<SearchResultItem[]>(c, items, {
        page: request.page,
        pageSize: request.pageSize,
        hasNext,
      });
    },
  );
}
