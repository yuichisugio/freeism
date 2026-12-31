/** @see ./api.ts */
import { describe, expect, it } from "vite-plus/test";

import { FetchError } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { parsePage } from "./api.ts";
import { detail, type FakeItem, page, storeId } from "./testing.ts";

const id = storeId("a");
/** 1件のページを読む。 */
const parse = (changes: Partial<FakeItem> = {}) => parsePage(id, page(detail({ id, ...changes })));

describe("parsePage", () => {
  it("並びの位置から、保存する項目だけを取り出す", () => {
    const found = parse({
      type: 2,
      users: 9000,
      rating: [4.5, 12],
      related: [storeId("b"), storeId("c")],
    });
    expect(found).toEqual({
      item: {
        id,
        type: "theme",
        name: "名前",
        category: "productivity/tools",
        users: 9000,
        ratingAverage: 4.5,
        ratingCount: 12,
        publishedAt: "2026-11-03T01:23:45Z",
        updatedAt: "2026-12-01T00:00:00Z",
        publisherId: "u1",
        publisherName: "作者",
        officialSite: "example.com",
      },
      relatedIds: [storeId("b"), storeId("c")],
    });
  });

  it("値のない項目を、nullか空の文字列にする", () => {
    const { item } = parse({ name: null, category: null, users: null, publisherName: null })!;
    expect(item).toMatchObject({
      name: "",
      category: null,
      users: null,
      ratingAverage: null,
      ratingCount: null,
      publisherName: "",
    });
  });

  it("公開日がなければ、最終更新日を使う", () => {
    const { item } = parse({ publishedAt: null, updatedAt: "2022-10-13T08:54:49Z" })!;
    expect(item.publishedAt).toBe("2022-10-13T08:54:49Z");
  });

  it.each([[[5]], [[7]]])("%jだけのページは、undefinedを返す", (data) => {
    expect(parsePage(id, page(data))).toBeUndefined();
  });

  it("データのないページは、FetchErrorにする", () => {
    expect(() => parsePage(id, "<html>同意の画面</html>")).toThrow(FetchError);
  });

  /** 本物の形から、1か所だけを変えた配列。 */
  const broken = (change: (data: any[]) => void) => {
    const data = detail({ id });
    change(data);
    return data;
  };
  it.each([
    ["別のID", broken((data) => (data[0][0] = storeId("b")))],
    ["知らない種類", broken((data) => (data[0][12] = 9))],
    ["文字列の利用者数", broken((data) => (data[0][14] = "4K"))],
    ["数の名前", broken((data) => (data[0][2] = 1))],
    ["作者のIDなし", broken((data) => (data[10][10] = null))],
    ["文字列の更新日", broken((data) => (data[14] = "2026-12-01"))],
    ["別の長さのエラー", [8]],
  ])("%sなら、形が変わったとみなしてCommandErrorにする", (_, data) => {
    expect(() => parsePage(id, page(data))).toThrow(CommandError);
  });
});
