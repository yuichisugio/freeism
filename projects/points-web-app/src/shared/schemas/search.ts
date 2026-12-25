import * as v from "valibot";

import { SEARCH_ITEM_TYPES } from "../contracts/search";

/**
 * 重複のない配列か。
 */
function hasNoDuplicates(items: readonly unknown[]): boolean {
  return new Set(items).size === items.length;
}

/**
 * 利用状態・公開範囲・編集権限の絞り込みと並び順の選択肢。
 * 先頭を既定値とし、画面の検索条件の選択肢にも使う。
 */
export const SEARCH_STATUS_FILTERS = ["ALL", "ACTIVE", "INACTIVE"] as const;
export const SEARCH_VISIBILITY_FILTERS = ["ALL", "PUBLIC", "PRIVATE"] as const;
export const SEARCH_PERMISSION_FILTERS = ["ALL", "EDITABLE", "NOT_EDITABLE"] as const;
export const SEARCH_SORTS = ["RELEVANCE", "NAME", "CREATED_AT_ASC", "CREATED_AT_DESC"] as const;

/**
 * 検索が受け付ける本文。
 * 検索語は前後の空白を除いてNFCへ正規化してから、Unicodeのコードポイント数で上限を検査する。
 * 省いた絞り込み・並び順・ページは既定値にする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#検索api
 */
export const searchRequestSchema = v.object({
  q: v.optional(v.pipe(v.string(), v.trim(), v.normalize("NFC"), v.maxCodePoints(100)), ""),
  types: v.optional(
    v.pipe(
      v.array(v.picklist(SEARCH_ITEM_TYPES)),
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
  statusFilter: v.optional(v.picklist(SEARCH_STATUS_FILTERS), "ALL"),
  visibilityFilter: v.optional(v.picklist(SEARCH_VISIBILITY_FILTERS), "ALL"),
  permissionFilter: v.optional(v.picklist(SEARCH_PERMISSION_FILTERS), "ALL"),
  sort: v.optional(v.picklist(SEARCH_SORTS), "RELEVANCE"),
  page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
  pageSize: v.optional(v.picklist([5, 20]), 20),
});
