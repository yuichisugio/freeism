import { describe, expect, it } from "vite-plus/test";

import { findRejectionReason } from "./settlement-access.ts";

/**
 * 取得できる人と見せる落札者の組み合わせは、`settlement-routes.worker.test.ts`で確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md 精算の画面とAPI
 */
describe("findRejectionReason", () => {
  const rejectedUsers = [{ userId: "rejected", reason: "INSUFFICIENT_BALANCE" as const }];

  it("結果が確定するまで、除かれた理由を知らせない", () => {
    expect(findRejectionReason({ status: "DEBITING", rejectedUsers }, "rejected")).toBeNull();
    expect(findRejectionReason({ status: "SETTLED", rejectedUsers }, "rejected")).toBe(
      "INSUFFICIENT_BALANCE",
    );
  });
});
