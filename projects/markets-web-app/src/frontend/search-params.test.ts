import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import {
  parseSearch,
  searchList,
  searchPage,
  searchText,
  stringifySearch,
} from "./search-params.ts";

describe("検索パラメータの読み書き", () => {
  it.each([
    ["?q=chair&page=2&watched=true", { q: "chair", page: 2, watched: true }],
    ["?status=OPEN&status=CLOSING", { status: ["OPEN", "CLOSING"] }],
    ["?priceMin=1.50&criterion=007", { priceMin: "1.50", criterion: "007" }],
    ["?q=%7B%22a%22%3A1%7D", { q: '{"a":1}' }],
  ])("%sを読み、同じ文字列へ書き戻す", (text, search) => {
    expect({ ...parseSearch(text) }).toEqual(search);
    expect(stringifySearch(search)).toBe(text);
  });

  it("値のない条件は書かない", () => {
    expect(stringifySearch({ q: undefined, status: [] })).toBe("");
  });
});

describe("検索パラメータの検証", () => {
  const schema = v.object({
    q: searchText,
    status: searchList(v.picklist(["OPEN", "CLOSING"])),
    page: searchPage,
  });

  it("数値に見える検索語と、1つだけの値も、決めた型で受け取る", () => {
    expect(v.parse(schema, parseSearch("?q=2026&status=OPEN&page=3"))).toEqual({
      q: "2026",
      status: ["OPEN"],
      page: 3,
    });
  });

  it("使えない値は、指定がないものとして扱う", () => {
    expect(v.parse(schema, parseSearch("?status=UNKNOWN&page=0"))).toEqual({});
  });
});
