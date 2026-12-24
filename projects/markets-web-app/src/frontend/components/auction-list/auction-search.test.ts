import * as v from "valibot";
import { expect, it } from "vite-plus/test";

import { toInputErrorCode } from "../../../shared/contracts/input-error-code.ts";
import { auctionFilterSchema, toFilterInput } from "./auction-search.ts";

// 画面のテストで使うDOMは、年が4桁でない日付を空にするため、入力の検証だけを確かめる。
it("ブラウザが受け付ける、年が6桁の日付は、書式の誤りとする", () => {
  const { issues = [] } = v.safeParse(auctionFilterSchema, {
    ...toFilterInput({}),
    startsFrom: "2026-12-25",
    endsTo: "202701-01-01",
  });
  expect(issues.map((issue) => [v.getDotPath(issue), toInputErrorCode(issue)])).toEqual([
    ["endsTo", "INVALID_FORMAT"],
  ]);
});
