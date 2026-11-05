import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import {
  pointResultDeltasOf,
  pointResultOperationOf,
  sumAmountParts,
  toNotificationView,
} from "./notification";

/**
 * 本人・評価軸・額から、増減の行を作る。
 * 本人を`undefined`にすると、本人未確定の宛先の行になる。
 */
function entry(userId: string | undefined, evaluationCriterionId: string, amount: string) {
  return { userId, evaluationCriterionId, deltaAmount: new BigNumber(amount) };
}

/**
 * 確定した行から、通知に入れる本人ごと・評価軸ごとの増減を求めることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 */
describe("ポイントの結果の増減", () => {
  it("本人ごと・評価軸ごとに合算し、本人未確定の行を除く", () => {
    expect(
      pointResultDeltasOf([
        entry("u1", "ec_a", "-3"),
        entry("u2", "ec_a", "3"),
        entry("u2", "ec_a", "-1.5"),
        entry("u1", "ec_b", "2"),
        entry(undefined, "ec_a", "1.5"),
      ]),
    ).toEqual([
      { userId: "u1", amounts: { ec_a: "-3", ec_b: "2" } },
      { userId: "u2", amounts: { ec_a: "1.5" } },
    ]);
  });

  it("増減が0の評価軸を除き、すべての評価軸で0の本人を除く", () => {
    expect(
      pointResultDeltasOf([
        entry("u1", "ec_a", "2"),
        entry("u1", "ec_a", "-2"),
        entry("u1", "ec_b", "1"),
        entry("u2", "ec_a", "5"),
        entry("u2", "ec_a", "-5"),
      ]),
    ).toEqual([{ userId: "u1", amounts: { ec_b: "1" } }]);
  });

  it("整数部30桁・小数部4桁の額を、桁を落とさずに足す", () => {
    const large = "999999999999999999999999999999.9999";
    expect(
      pointResultDeltasOf([entry("u1", "ec_a", large), entry("u1", "ec_a", "0.0001")]),
    ).toEqual([{ userId: "u1", amounts: { ec_a: "1000000000000000000000000000000" } }]);
  });
});

/**
 * 確定の回ごとに追記した額を、評価軸ごとに合算することを確かめる。
 */
describe("回ごとの額の合算", () => {
  it("評価軸ごとに34桁を正確に足し、現れた順に並べる", () => {
    expect(
      sumAmountParts([
        { ec_a: "999999999999999999999999999999.9999", ec_b: "-1" },
        { ec_b: "3", ec_a: "0.0001" },
        { ec_c: "-0.5" },
      ]),
    ).toEqual({ ec_a: "1000000000000000000000000000000", ec_b: "2", ec_c: "-0.5" });
  });
});

/**
 * 冪等性の操作から、ポイントの結果の通知の操作を決めることを確かめる。
 */
describe("ポイントの結果の操作", () => {
  it("画面とCSVの確定を同じ操作にまとめる", () => {
    expect(pointResultOperationOf("DIRECT_EVALUATION_COMMIT")).toBe("DIRECT_EVALUATION");
    expect(pointResultOperationOf("DIRECT_EVALUATION_CSV_COMMIT")).toBe("DIRECT_EVALUATION");
    expect(pointResultOperationOf("MONTHLY_EVALUATION_SETTING_COMMIT")).toBe("SUBSTITUTION");
    expect(pointResultOperationOf("MONTHLY_EVALUATION_SETTING_CSV_COMMIT")).toBe("SUBSTITUTION");
    expect(pointResultOperationOf("TRANSFER_COMMIT")).toBe("TRANSFER");
    expect(pointResultOperationOf("TRANSFER_CSV_COMMIT")).toBe("TRANSFER");
    expect(pointResultOperationOf("EXCHANGE_COMMIT")).toBe("EXCHANGE");
    expect(pointResultOperationOf("EXCHANGE_CSV_COMMIT")).toBe("EXCHANGE");
    expect(pointResultOperationOf("CLAIM_COMMIT")).toBe("CLAIM");
    expect(pointResultOperationOf("SETTLEMENT_DEBIT")).toBe("SETTLEMENT");
  });

  it("ポイントを増減しない操作は、例外にする", () => {
    expect(() => pointResultOperationOf("ANNOUNCEMENT_SEND")).toThrow();
  });
});

/**
 * 保存した通知の行を、応答に使う形へ変えることを確かめる。
 */
describe("通知の表示用の形", () => {
  const row = {
    id: "ntf_1",
    readAt: null,
    createdAt: 1_000,
  };

  it("ポイントの結果は、回ごとの額を評価軸ごとに合算した`amounts`にする", () => {
    expect(
      toNotificationView({
        ...row,
        notificationType: "POINT_RESULT",
        payload: {
          targets: [{ type: "EVALUATION_CRITERION", id: "ec_a", name: "貢献" }],
          detail: { operation: "TRANSFER", amountParts: [{ ec_a: "3" }, { ec_a: "-1" }] },
        },
      }),
    ).toEqual({
      notificationId: "ntf_1",
      notificationType: "POINT_RESULT",
      targets: [{ type: "EVALUATION_CRITERION", id: "ec_a", name: "貢献" }],
      detail: { operation: "TRANSFER", amounts: { ec_a: "2" } },
      readAt: null,
      createdAt: 1_000,
    });
  });

  it("状態の変更は、保存した`detail`をそのまま返す", () => {
    expect(
      toNotificationView({
        ...row,
        notificationType: "TARGET_STATUS_CHANGE",
        payload: {
          targets: [{ type: "POINT_PACKAGE", id: "pkg", name: null }],
          detail: { status: "DELETED" },
        },
      }),
    ).toMatchObject({
      targets: [{ type: "POINT_PACKAGE", id: "pkg", name: null }],
      detail: { status: "DELETED" },
    });
  });

  it("種類と形の合わない`payload`は、例外にする", () => {
    expect(() =>
      toNotificationView({
        ...row,
        notificationType: "TARGET_STATUS_CHANGE",
        payload: { targets: [], detail: { change: "ADDED" } },
      }),
    ).toThrow();
  });
});
