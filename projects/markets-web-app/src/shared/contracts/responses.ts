import * as v from "valibot";

const responseMetaSchema = v.object({
  requestId: v.pipe(v.string(), v.examples(["req_550e8400-e29b-41d4-a716-446655440000"])),
});

const pageMetaSchema = v.object({
  ...responseMetaSchema.entries,
  page: v.pipe(v.number(), v.integer(), v.minValue(1)),
  pageSize: v.pipe(v.number(), v.integer(), v.minValue(1)),
  hasPrevious: v.boolean(),
  hasNext: v.boolean(),
});

/**
 * 1件か全件を返す成功の本文`{ data, meta }`の定義を作る。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#成功時の応答
 */
export function dataResponseSchema<const Data extends v.GenericSchema>(data: Data) {
  return v.object({ data, meta: responseMetaSchema });
}

/**
 * ページに分ける一覧の、成功の本文`{ data, meta }`の定義を作る。
 * `additionalMeta`には、`meta`へページ情報に加えて入れる項目を渡す。
 */
export function pageResponseSchema<const Item extends v.GenericSchema>(
  item: Item,
  additionalMeta: v.ObjectEntries = {},
) {
  return v.object({
    data: v.array(item),
    meta: v.object({ ...pageMetaSchema.entries, ...additionalMeta }),
  });
}

/** 1件か全件を返す成功の本文。 */
export interface DataResponse<Data> {
  data: Data;
  meta: v.InferOutput<typeof responseMetaSchema>;
}

/**
 * ページに分ける一覧の、成功の本文。
 * `AdditionalMeta`には、`meta`へページ情報に加えて入れる項目を渡す。
 */
export interface PageResponse<Item, AdditionalMeta extends object = object> {
  data: Item[];
  meta: v.InferOutput<typeof pageMetaSchema> & AdditionalMeta;
}
