import { describe, expect, it } from "vite-plus/test";

import { createSettlementNotifications } from "./settlement-notifications.ts";

const SETTLEMENT_ID = "settlement";

describe("createSettlementNotifications", () => {
  it.each([
    {
      status: "SETTLED" as const,
      expected: [
        ["AUCTION_SETTLED", SETTLEMENT_ID, ["seller"]],
        ["AUCTION_WON", SETTLEMENT_ID, ["winner"]],
        ["AUCTION_LOST", undefined, ["loser"]],
      ],
    },
    {
      status: "SETTLEMENT_FAILED" as const,
      expected: [
        ["SETTLEMENT_FAILED", SETTLEMENT_ID, ["seller", "winner"]],
        ["SETTLEMENT_FAILED", undefined, ["loser"]],
      ],
    },
  ])(
    "終了時の精算が「$status」なら、精算を開ける人だけに精算を対象として知らせる",
    ({ status, expected }) => {
      expect(
        listNotifications({
          status,
          buyerUserId: null,
          winnerUserIds: ["winner"],
          bidderUserIds: ["winner", "loser"],
        }),
      ).toEqual(expected);
    },
  );

  it.each([
    { status: "SETTLED" as const, type: "BUY_NOW_SETTLED", recipients: ["buyer", "seller"] },
    {
      status: "SETTLEMENT_FAILED" as const,
      type: "SETTLEMENT_FAILED",
      recipients: ["buyer", "seller"],
    },
    { status: "FAILED_RESTORED" as const, type: "BUY_NOW_FAILED", recipients: ["buyer"] },
  ])(
    "即時購入の精算が「$status」なら、「$recipients」へ精算を対象として知らせる",
    ({ status, type, recipients }) => {
      expect(
        listNotifications({
          status,
          buyerUserId: "buyer",
          winnerUserIds: ["buyer"],
          bidderUserIds: [],
        }),
      ).toEqual([[type, SETTLEMENT_ID, recipients]]);
    },
  );
});

/** 通知を、種類・対象の精算・宛先の組で返す。オークションが対象なら、精算を`undefined`とする。 */
function listNotifications(
  result: Omit<
    Parameters<typeof createSettlementNotifications>[0],
    "settlementId" | "sellerUserId"
  >,
) {
  return createSettlementNotifications({
    settlementId: SETTLEMENT_ID,
    sellerUserId: "seller",
    ...result,
  }).map(({ notificationType, settlementId, recipientUserIds }) => [
    notificationType,
    settlementId,
    recipientUserIds,
  ]);
}
