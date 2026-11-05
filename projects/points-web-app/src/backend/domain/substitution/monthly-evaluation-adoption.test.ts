import { describe, expect, it } from "vite-plus/test";

import type { MonthlyEvaluationMode } from "../monthly-evaluation-settings/monthly-evaluation-setting";
import {
  appliedModeAt,
  appliedVersionAt,
  directAdoptionStartOf,
  isDirectEvaluationAdopted,
} from "./monthly-evaluation-adoption";

/**
 * `方式@適用開始時刻`の文字列から、月別設定のバージョンを作る。
 */
function versionsOf(...specs: string[]) {
  return specs.map((spec, index) => {
    const [evaluationMode, effectiveAt] = spec.split("@") as [MonthlyEvaluationMode, string];
    return { id: `v${index + 1}`, evaluationMode, effectiveAt: Number(effectiveAt) };
  });
}

/**
 * ある時点で適用するバージョンと方式を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 */
describe("適用する月別設定", () => {
  const versions = versionsOf("DIRECT@100", "SUBSTITUTION@200", "DIRECT@300");

  it("その時点までに適用を始めた最新のバージョンを返す", () => {
    expect(appliedVersionAt(versions, 99)).toBeNull();
    expect(appliedVersionAt(versions, 100)?.id).toBe("v1");
    expect(appliedVersionAt(versions, 299)?.id).toBe("v2");
    expect(appliedVersionAt(versions, 300)?.id).toBe("v3");
  });

  it("バージョンがなければ直接評価とする", () => {
    expect(appliedModeAt([], 100)).toBe("DIRECT");
    expect(appliedModeAt(versions, 99)).toBe("DIRECT");
    expect(appliedModeAt(versions, 250)).toBe("SUBSTITUTION");
    expect(appliedModeAt(versions, 350)).toBe("DIRECT");
  });
});

/**
 * 直接評価を、その時点で採用中とするかの判定を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 */
describe("直接評価の採用", () => {
  it("月別設定がなければ採用する", () => {
    expect(isDirectEvaluationAdopted(150, [], 400)).toBe(true);
  });

  it("登録の後に代用評価へ切り替えると、切替の時点から採用しない", () => {
    const versions = versionsOf("DIRECT@100", "SUBSTITUTION@200");

    expect(isDirectEvaluationAdopted(150, versions, 199)).toBe(true);
    expect(isDirectEvaluationAdopted(150, versions, 200)).toBe(false);
  });

  it("登録と代用評価への切替が同じミリ秒なら採用しない", () => {
    expect(isDirectEvaluationAdopted(200, versionsOf("SUBSTITUTION@200"), 200)).toBe(false);
  });

  it("直接評価へ戻した後も、切替より前の登録は採用せず、戻した後の登録は採用する", () => {
    const versions = versionsOf("DIRECT@100", "SUBSTITUTION@200", "DIRECT@300");

    expect(isDirectEvaluationAdopted(150, versions, 400)).toBe(false);
    expect(isDirectEvaluationAdopted(350, versions, 400)).toBe(true);
  });

  it("採用を始める時刻は、その時点までに適用を始めた最後の代用評価の時刻とする", () => {
    const versions = versionsOf("DIRECT@100", "SUBSTITUTION@200", "DIRECT@300", "SUBSTITUTION@500");

    expect(directAdoptionStartOf(versionsOf("DIRECT@100"), 400)).toBeNull();
    expect(directAdoptionStartOf(versions, 400)).toBe(200);
    expect(directAdoptionStartOf(versions, 500)).toBe(500);
  });
});
