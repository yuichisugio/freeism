import BigNumber from "bignumber.js";

import type { EvaluationCriterionStatus } from "../evaluation-criteria/evaluation-criterion";
import { truncateToUnit } from "../money/amount";

/**
 * 金額の種類。
 * 残高と累計評価額は、評価軸ごとに別々に公開設定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開する情報と画面の構成
 */
export const POINT_AMOUNT_METRICS = ["BALANCE", "EVALUATION_TOTAL"] as const;

export type PointAmountMetric = (typeof POINT_AMOUNT_METRICS)[number];

/**
 * 本人と評価軸の口座を、評価軸の現在の情報と金額の公開範囲とともに読んだもの。
 * 公開範囲の行がない口座は、残高・累計評価額とも非公開とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export interface PointAccountSummary {
  evaluationCriterionId: string;
  name: string;
  status: EvaluationCriterionStatus;
  isCriterionPublic: boolean;
  minimumUnit: BigNumber;
  balance: BigNumber;
  evaluationTotal: BigNumber;
  isBalancePublic: boolean;
  isEvaluationTotalPublic: boolean;
}

/**
 * 本人が保存する、評価軸ごとの金額の公開設定。
 * 省いた公開設定は変えない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#本人のプロフィール設定api
 */
export interface PointAmountVisibilityChange {
  evaluationCriterionId: string;
  isBalancePublic?: boolean;
  isEvaluationTotalPublic?: boolean;
}

/**
 * 現在の最小単位で新しく使える額`spendableBalance`を求める。
 * 残高が正なら最小単位の整数倍へ切り下げ、0以下なら0とする。
 * 作成済みの競売の精算には、この額でなく実残高を使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 * @see ./point-account.test.ts
 */
export function spendableBalanceOf(balance: BigNumber, minimumUnit: BigNumber): BigNumber {
  return balance.isGreaterThan(0) ? truncateToUnit(balance, minimumUnit) : new BigNumber(0);
}

/**
 * 本人以外にその金額を見せられるかを判定する。
 * 評価軸が公開で、その金額を本人が公開した場合に見せる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開する情報と画面の構成
 */
export function isAmountPublic(account: PointAccountSummary, metric: PointAmountMetric): boolean {
  const isMetricPublic =
    metric === "BALANCE" ? account.isBalancePublic : account.isEvaluationTotalPublic;
  return account.isCriterionPublic && isMetricPublic;
}
