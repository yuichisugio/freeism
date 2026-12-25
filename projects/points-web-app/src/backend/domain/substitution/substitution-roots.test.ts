import { describe, expect, it } from "vite-plus/test";

import { recipientKeyOf } from "../distribution/recipient-key";
import { formatTicks, toTicks } from "../money/amount-ticks";
import { substituteTicks, substitutionRootsOf } from "./substitution-roots";

const [A, B, C] = ["a", "b", "c"].map((id) => `USER:${id}`) as [string, string, string];
const PENDING_B = recipientKeyOf({ type: "URL", profileUrls: ["https://github.com/b"] });

/**
 * 金額の文字列で代用の額を求め、金額の文字列で返す。
 */
function substitute(source: string, coefficient: string, unit: string): string {
  return formatTicks(substituteTicks(toTicks(source), toTicks(coefficient), toTicks(unit)));
}

/**
 * 受取先キー → 額（金額の文字列）の寄与から代用評価の根を求め、`名前=額`の並びにする。
 */
function rootsOf(
  contributions: [string, string][],
  coefficient: string,
  unit = "0.0001",
): string[] {
  return substitutionRootsOf(
    contributions.map(([recipientKey, amount]) => ({ recipientKey, ticks: toTicks(amount) })),
    toTicks(coefficient),
    toTicks(unit),
  ).map(({ recipientKey, ticks }) => {
    const name = recipientKey === PENDING_B ? "PENDING_B" : recipientKey.replace("USER:", "");
    return `${name.toUpperCase()}=${formatTicks(ticks)}`;
  });
}

/**
 * 代用元の額に係数を掛ける計算を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 */
describe("代用の額の計算", () => {
  it("代用元の額に係数を掛け、負の係数や負の額も掛ける", () => {
    expect(substitute("100", "1.5", "0.0001")).toBe("150");
    expect(substitute("100", "-0.3", "0.0001")).toBe("-30");
    expect(substitute("-100", "-0.3", "0.0001")).toBe("30");
    expect(substitute("100", "0", "0.0001")).toBe("0");
  });

  it("付与先の最小単位へ0方向に切り捨てる", () => {
    expect(substitute("0.0001", "0.5", "0.0001")).toBe("0");
    expect(substitute("0.256", "0.5", "0.05")).toBe("0.1");
    expect(substitute("-0.256", "0.5", "0.05")).toBe("-0.1");
  });
});

/**
 * 1件の元評価から、受取先ごとの代用評価の根を作る計算を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 */
describe("代用評価の根", () => {
  it("本人の評価額と分配の受取額に、それぞれ係数を掛ける", () => {
    expect(
      rootsOf(
        [
          [A, "100"],
          [B, "40"],
          [C, "10"],
        ],
        "0.5",
      ),
    ).toEqual(["A=50", "B=20", "C=5"]);
    // 同じ人への別件の元評価は、元評価ごとに計算する。
    expect(rootsOf([[A, "60"]], "0.5")).toEqual(["A=30"]);
  });

  it("同じ受取先への別経路の受取額は、係数を掛ける前に合計する", () => {
    expect(
      rootsOf(
        [
          [A, "100"],
          [B, "30"],
          [B, "10"],
        ],
        "0.5",
      ),
    ).toEqual(["A=50", "B=20"]);
  });

  it("本人の評価額と本人へ戻った受取額は、合計してから係数を掛ける", () => {
    expect(
      rootsOf(
        [
          [A, "0.0001"],
          [A, "0.0001"],
        ],
        "0.5",
      ),
    ).toEqual(["A=0.0001"]);
  });

  it("受領待ちの宛先にも、その宛先の根を作る", () => {
    expect(
      rootsOf(
        [
          [PENDING_B, "40"],
          [A, "100"],
        ],
        "0.5",
      ),
    ).toEqual(["A=50", "PENDING_B=20"]);
  });

  it("0と負の結果も根にし、受取先キーの順に並べる", () => {
    expect(
      rootsOf(
        [
          [C, "10"],
          [B, "0"],
          [A, "-100"],
        ],
        "0.3",
      ),
    ).toEqual(["A=-30", "B=0", "C=3"]);
  });
});
