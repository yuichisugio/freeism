import type { EvaluationResultRow } from "../../domain/points/evaluation-result";

/**
 * 評価結果一覧の絞り込み。
 * 代用評価の操作者と初回の通信IDは、行が参照する月別設定のバージョンの値で比べる。
 */
export interface EvaluationResultFilters {
  evaluationMonth?: string;
  firstLedgerEntryId?: string;
  actorUserId?: string;
  requestId?: string;
}

/**
 * 評価結果一覧の1ページを読む条件。
 */
export interface EvaluationResultQuery extends EvaluationResultFilters {
  evaluationCriterionId: string;
  offset: number;
  limit: number;
}

/**
 * 評価軸の評価結果の読み出し。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidevaluations
 */
export interface EvaluationResultRepository {
  /**
   * 評価軸の直接評価・代用評価の初回行を、登録日時・IDの新しい順に`offset`から`limit`件返す。
   * 採用されていない月の直接評価も含める。
   */
  listRows(query: EvaluationResultQuery): Promise<EvaluationResultRow[]>;
}
