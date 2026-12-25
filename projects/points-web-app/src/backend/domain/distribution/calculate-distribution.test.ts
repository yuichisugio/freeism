import { describe, expect, it } from "vite-plus/test";

import { toTicks } from "../money/amount-ticks";
import {
  calculateDistribution,
  type DistributionInput,
  type DistributionResult,
  type DistributorSetting,
  type EvaluationWeights,
} from "./calculate-distribution";
import { recipientKeyOf } from "./recipient-key";

const A = "USER:usr_a";
const B = "USER:usr_b";
const C = "USER:usr_c";
const D = "USER:usr_d";

/**
 * 評価軸ID → 受取先キー → 評価の正負合算（金額の文字列）から、計算に使う重みを作る。
 */
function weightsOf(entries: Record<string, Record<string, string>>): EvaluationWeights {
  return new Map(
    Object.entries(entries).map(([evaluationCriterionId, byRecipient]) => [
      evaluationCriterionId,
      new Map(Object.entries(byRecipient).map(([key, amount]) => [key, toTicks(amount)])),
    ]),
  );
}

/**
 * 展開後の計算元の軸の割合（評価軸ID → 割合）を作る。
 */
function criteriaOf(entries: Record<string, number>) {
  return Object.entries(entries).map(([evaluationCriterionId, weight]) => ({
    evaluationCriterionId,
    weight: BigInt(weight),
  }));
}

/**
 * 割合で配る設定を作る。
 */
function percentOf(percent: string, criteria: Record<string, number>): DistributorSetting {
  return {
    distributionBasis: "PERCENT",
    distributionValueTicks: toTicks(percent),
    criterionWeights: criteriaOf(criteria),
  };
}

/**
 * 固定額で配る設定を作る。
 */
function fixedOf(amount: string, criteria: Record<string, number>): DistributorSetting {
  return {
    distributionBasis: "FIXED_AMOUNT",
    distributionValueTicks: toTicks(amount),
    criterionWeights: criteriaOf(criteria),
  };
}

/**
 * Aさんが受け取った額を分配する入力を作る。
 */
function inputOf(
  received: string,
  setting: DistributorSetting,
  evaluationWeights: EvaluationWeights,
  unit = "1",
): DistributionInput {
  return {
    sourceRecipientKey: A,
    receivedTicks: toTicks(received),
    unitTicks: toTicks(unit),
    setting,
    evaluationWeights,
  };
}

/**
 * 成立した分配の期待値を作る。
 * 他者への配分は、受取先キーと金額の文字列の組を受取先キーの順に渡す。
 */
function established(
  frame: string,
  self: string,
  allocations: [recipientKey: string, amount: string][],
): DistributionResult {
  return {
    status: "ESTABLISHED",
    frameTicks: toTicks(frame),
    selfTicks: toTicks(self),
    allocations: allocations.map(([recipientKey, amount]) => ({
      recipientKey,
      ticks: toTicks(amount),
    })),
  };
}

/**
 * 1回の分配の計算を、仕様の数値例で確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#配分の計算順序
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#合算単位と端数
 */
describe("1回の分配の計算", () => {
  it("評価軸への額30を、Bさん60・Cさん40の重みで18と12に分ける", () => {
    const result = calculateDistribution(
      inputOf("100", percentOf("30", { X: 1 }), weightsOf({ X: { [B]: "60", [C]: "40" } })),
    );

    expect(result).toEqual(
      established("30", "0", [
        [B, "18"],
        [C, "12"],
      ]),
    );
  });

  it("人物未特定の宛先にも、正負合算した重みで配る", () => {
    const destinationB = recipientKeyOf({ type: "URL", profileUrls: ["https://github.com/b"] });

    const result = calculateDistribution(
      inputOf(
        "100",
        percentOf("30", { X: 1 }),
        weightsOf({ X: { [A]: "0", [destinationB]: "60", [C]: "40" } }),
      ),
    );

    expect(result).toEqual(
      established("30", "0", [
        [C, "12"],
        [destinationB, "18"],
      ]),
    );
  });

  describe("分配枠", () => {
    it.each([
      ["3", "9"],
      ["1", "10"],
    ])("受取額12・固定額10・単位%sなら、枠は%sにする", (unit, frame) => {
      const result = calculateDistribution(
        inputOf("12", fixedOf("10", { X: 1 }), weightsOf({ X: { [B]: "1" } }), unit),
      );

      expect(result).toEqual(established(frame, "0", [[B, frame]]));
    });

    it("固定額が受取額を超える場合は、受取額を上限にする", () => {
      const result = calculateDistribution(
        inputOf("7", fixedOf("10", { X: 1 }), weightsOf({ X: { [B]: "1" } })),
      );

      expect(result).toEqual(established("7", "0", [[B, "7"]]));
    });

    it("単位0.05で1.05の30％を配る場合は、0.315から枠0.30を求める", () => {
      const result = calculateDistribution(
        inputOf("1.05", percentOf("30", { X: 1 }), weightsOf({ X: { [B]: "1" } }), "0.05"),
      );

      expect(result).toEqual(established("0.3", "0", [[B, "0.3"]]));
    });

    it("小数の割合も、整数のまま計算する", () => {
      const result = calculateDistribution(
        inputOf("100", percentOf("12.3456", { X: 1 }), weightsOf({ X: { [B]: "1" } }), "0.0001"),
      );

      expect(result).toEqual(established("12.3456", "0", [[B, "12.3456"]]));
    });

    it("受取額が最小単位以下なら、分配を始めない", () => {
      const result = calculateDistribution(
        inputOf("1", percentOf("100", { X: 1 }), weightsOf({ X: { [B]: "1" } })),
      );

      expect(result).toEqual({ status: "NOT_STARTED" });
    });

    it.each([
      ["10", established("1", "0", [[B, "1"]])],
      ["5", { status: "NOT_STARTED" }],
    ])("最小単位1で10％を配る場合、受取額%sの枠は単位で切り下げる", (received, expected) => {
      const result = calculateDistribution(
        inputOf(received, percentOf("10", { X: 1 }), weightsOf({ X: { [B]: "1" } })),
      );

      expect(result).toEqual(expected);
    });
  });

  describe("計算元の軸の除外", () => {
    // Zポイント30を、P（X軸60％・Y軸40％）で配る。
    // X軸にはBさん、Y軸にはCさんだけが正の評価を持つため、各人の額は各軸で配る額になる。
    it.each<[string, Record<string, number>, EvaluationWeights, DistributionResult]>([
      [
        "P・X・Yが有効",
        { X: 60, Y: 40 },
        weightsOf({ X: { [B]: "1" }, Y: { [C]: "1" } }),
        established("30", "0", [
          [B, "18"],
          [C, "12"],
        ]),
      ],
      [
        "P・Yが有効、Xが停止中",
        { Y: 40 },
        weightsOf({ X: { [B]: "1" }, Y: { [C]: "1" } }),
        established("30", "0", [[C, "30"]]),
      ],
      [
        "P・Xが有効、Yが停止中",
        { X: 60 },
        weightsOf({ X: { [B]: "1" }, Y: { [C]: "1" } }),
        established("30", "0", [[B, "30"]]),
      ],
      [
        "X・Yとも停止中、またはPが停止中で他に登録パッケージがない",
        {},
        weightsOf({ X: { [B]: "1" }, Y: { [C]: "1" } }),
        { status: "NOT_STARTED" },
      ],
      [
        "P・X・Yが有効、Xに正の評価がない",
        { X: 60, Y: 40 },
        weightsOf({ X: { [B]: "0" }, Y: { [C]: "1" } }),
        established("30", "0", [[C, "30"]]),
      ],
      [
        "P・X・Yが有効、X・Yとも正の評価がない",
        { X: 60, Y: 40 },
        weightsOf({ X: { [B]: "0" }, Y: { [C]: "-1" } }),
        { status: "NOT_STARTED" },
      ],
    ])("%s", (_, criteria, evaluationWeights, expected) => {
      const result = calculateDistribution(
        inputOf("30", fixedOf("30", criteria), evaluationWeights),
      );

      expect(result).toEqual(expected);
    });

    it.each([
      ["作成したばかりで評価がない", weightsOf({})],
      ["全員の累計評価額が0", weightsOf({ X: { [A]: "0", [B]: "0", [C]: "0" } })],
      ["全員の累計評価額が負", weightsOf({ X: { [A]: "-5", [B]: "-20", [C]: "-10" } })],
    ])("正の重みの合計が0（%s）の軸だけなら、分配を始めない", (_, evaluationWeights) => {
      const result = calculateDistribution(
        inputOf("100", percentOf("30", { X: 1 }), evaluationWeights),
      );

      expect(result).toEqual({ status: "NOT_STARTED" });
    });

    it("別人の＋100と−200なら、軸全体の合計が負でも正の重み100で配る", () => {
      const result = calculateDistribution(
        inputOf("100", percentOf("30", { X: 1 }), weightsOf({ X: { [B]: "100", [C]: "-200" } })),
      );

      expect(result).toEqual(established("30", "0", [[B, "30"]]));
    });

    it("軸の間で同じ剰余なら、渡した順ではなく評価軸IDの昇順で配る", () => {
      const result = calculateDistribution(
        inputOf(
          "3",
          fixedOf("3", { crit_b: 1, crit_a: 1 }),
          weightsOf({ crit_a: { [B]: "1" }, crit_b: { [C]: "1" } }),
        ),
      );

      expect(result).toEqual(
        established("3", "0", [
          [B, "2"],
          [C, "1"],
        ]),
      );
    });
  });

  describe("全員への配分判定", () => {
    // Y2・Y4を、計算元X・Zへ50％ずつ配る。
    // XではBさん・Cさん、ZではBさん・Dさんが同じ正の重みを持つ。
    const weights = weightsOf({
      X: { [B]: "1", [C]: "1" },
      Z: { [B]: "1", [D]: "1" },
    });

    it("Y2では、Cさん・Dさんの候補額が0になるため、Bさんを含め全員0の不成立にする", () => {
      const result = calculateDistribution(inputOf("10", fixedOf("2", { X: 1, Z: 1 }), weights));

      expect(result).toEqual({ status: "NOT_ESTABLISHED", frameTicks: toTicks("2") });
    });

    it("Y4では、軸ごとの候補額を合算してBさん2・Cさん1・Dさん1にする", () => {
      const result = calculateDistribution(inputOf("10", fixedOf("4", { X: 1, Z: 1 }), weights));

      expect(result).toEqual(
        established("4", "0", [
          [B, "2"],
          [C, "1"],
          [D, "1"],
        ]),
      );
    });

    it("分配元本人への割当は、本人分として他者への配分と分ける", () => {
      const result = calculateDistribution(
        inputOf("100", percentOf("30", { X: 1 }), weightsOf({ X: { [A]: "50", [B]: "50" } })),
      );

      expect(result).toEqual(established("30", "15", [[B, "15"]]));
    });

    it("分配元本人の候補額が最小単位未満でも、不成立にする", () => {
      const result = calculateDistribution(
        inputOf("100", percentOf("30", { X: 1 }), weightsOf({ X: { [A]: "1", [B]: "999" } })),
      );

      expect(result).toEqual({ status: "NOT_ESTABLISHED", frameTicks: toTicks("30") });
    });
  });
});
