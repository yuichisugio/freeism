import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import type { SearchRepository } from "../../usecases/ports/search-repository";
import { searchItems } from "../../usecases/search/search-items";
import type { V1Env } from "../api-env";
import { optionalReadScope } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { requestValidator } from "../openapi";
import { pageResponse } from "../success-response";

/**
 * 検索の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 */
export interface SearchRouteDependencies {
  createSearchRepository: (env: Env) => SearchRepository;
}

/**
 * 重複のない配列か。
 */
function hasNoDuplicates(items: readonly unknown[]): boolean {
  return new Set(items).size === items.length;
}

/**
 * 検索が受け付ける本文。
 * 検索語は前後の空白を除いてNFCへ正規化してから、Unicodeのコードポイント数で上限を検査する。
 * 省いた絞り込み・並び順・ページは既定値にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検索api
 */
const searchRequestSchema = v.object({
  q: v.optional(v.pipe(v.string(), v.trim(), v.normalize("NFC"), v.maxCodePoints(100)), ""),
  types: v.optional(
    v.pipe(
      v.array(v.picklist(["USER", "EVALUATION_CRITERION", "POINT_PACKAGE"])),
      v.minLength(1),
      v.check((items) => hasNoDuplicates(items)),
    ),
  ),
  ids: v.optional(
    v.pipe(
      v.array(v.string()),
      v.minLength(1),
      v.maxLength(100),
      v.check((items) => hasNoDuplicates(items)),
    ),
  ),
  statusFilter: v.optional(v.picklist(["ALL", "ACTIVE", "INACTIVE"]), "ALL"),
  visibilityFilter: v.optional(v.picklist(["ALL", "PUBLIC", "PRIVATE"]), "ALL"),
  permissionFilter: v.optional(v.picklist(["ALL", "EDITABLE", "NOT_EDITABLE"]), "ALL"),
  sort: v.optional(
    v.picklist(["RELEVANCE", "NAME", "CREATED_AT_ASC", "CREATED_AT_DESC"]),
    "RELEVANCE",
  ),
  page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
  pageSize: v.optional(v.picklist([5, 20]), 20),
});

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
      return pageResponse(c, items, { page: request.page, pageSize: request.pageSize, hasNext });
    },
  );
}
