import * as v from "valibot";
import { expect, it } from "vite-plus/test";

import { toInputErrorCode } from "../../../shared/contracts/input-error-code.ts";
import { createListingSchema, EMPTY_AUCTION } from "./listing-form.ts";

// 画面のテストで使うDOMは、年が4桁でない日時を空にするため、入力の変換だけを確かめる。
it("ブラウザが受け付ける、年が6桁の日時は、書式の誤りとする", () => {
  const { issues = [] } = v.safeParse(createListingSchema(), {
    pointsConnectionId: "connection-1",
    auctions: [{ ...EMPTY_AUCTION, startsAt: "2026-12-25T10:00", endsAt: "202701-01-01T10:00" }],
  });
  const issue = issues.find((candidate) => v.getDotPath(candidate) === "auctions.0.endsAt");
  expect(issue && toInputErrorCode(issue)).toBe("INVALID_FORMAT");
});
