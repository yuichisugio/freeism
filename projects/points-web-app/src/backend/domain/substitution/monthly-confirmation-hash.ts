import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";

/**
 * 1つの月の確認内容。
 * 試算の応答の月の項目と、その月の全部の`changes`（ページで分けない）に、確定する代用元のIDを加える。
 * 代用元のIDは、応答で隠す非公開の代用元も区別するため、サーバーで決めた値（直接評価では`null`）とする。
 */
export interface MonthlyConfirmation {
  evaluationMonth: string;
  current: unknown;
  proposed: unknown;
  summary: unknown;
  changes: readonly unknown[];
  proposedSourceEvaluationCriterionId: string | null;
}

/**
 * 1つの月の確認内容の検証値を求める。
 * 確定では月ごとに保存し、再送で確定済みの月の確認内容を組み直すときに使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価代用のapi
 * @see ./monthly-confirmation-hash.test.ts
 */
export function monthlyConfirmationHashOf(confirmation: MonthlyConfirmation): Promise<string> {
  return hashCanonicalJson(confirmation);
}

/**
 * 全部の月の確認内容の検証値（`validationHash`）を、月の検証値を古い月の順に並べた配列から求める。
 * ページによらず同じ値になる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価代用のapi
 * @see ./monthly-confirmation-hash.test.ts
 */
export function validationHashOfMonths(monthHashes: readonly string[]): Promise<string> {
  return hashCanonicalJson(monthHashes);
}
