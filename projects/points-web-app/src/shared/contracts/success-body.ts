import * as v from "valibot";

/**
 * 成功の本文の`meta`のうち、通信IDだけのもの。
 */
const requestMetaSchema = v.object({ requestId: v.string() });

/**
 * 一覧の1ページの成功の本文の`meta`。
 * 通信IDに加えて、1から始まる現在のページ・1ページの件数・前後のページの有無を入れる。
 */
const pageMetaSchema = v.object({
  requestId: v.string(),
  page: v.pipe(v.number(), v.integer()),
  pageSize: v.pipe(v.number(), v.integer()),
  hasPrevious: v.boolean(),
  hasNext: v.boolean(),
});

/**
 * 成功の本文`{ data, meta }`のうち、`meta`が通信IDだけのもの。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#成功時の応答
 */
export function successBodySchema<TData extends v.GenericSchema>(data: TData) {
  return v.object({ data, meta: requestMetaSchema });
}

/**
 * 一覧の1ページの成功の本文。
 * 通知の未読の総数のような一覧ごとの補足は、`extraMeta`で`meta`へ加える。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#成功時の応答
 */
export function pageBodySchema<
  TItem extends v.GenericSchema,
  TExtraMeta extends v.ObjectEntries = Record<never, never>,
>(item: TItem, extraMeta?: TExtraMeta) {
  return v.object({
    data: v.array(item),
    meta: v.object({ ...pageMetaSchema.entries, ...(extraMeta as TExtraMeta) }),
  });
}

/**
 * 一覧を含む単一の対象の成功の本文。
 * `data`は単一の対象とし、`meta`には対象の中の一覧のページ情報を入れる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#成功時の応答
 */
export function detailPageBodySchema<TData extends v.GenericSchema>(data: TData) {
  return v.object({ data, meta: pageMetaSchema });
}

/**
 * 成功の本文の型。
 * 画面は応答を実行時に検証せず、この型として受け取る。
 */
export interface SuccessBody<TData> {
  data: TData;
  meta: v.InferOutput<typeof requestMetaSchema>;
}

/**
 * 一覧の1ページの成功の本文の型。
 * 通知の未読の総数のような一覧ごとの補足は、`TExtraMeta`で`meta`へ加える。
 */
export interface PageBody<TItem, TExtraMeta extends object = object> {
  data: TItem[];
  meta: v.InferOutput<typeof pageMetaSchema> & TExtraMeta;
}
