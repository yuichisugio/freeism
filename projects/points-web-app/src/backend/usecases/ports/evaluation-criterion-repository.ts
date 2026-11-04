import type {
  EvaluationCriterion,
  EvaluationCriterionSettings,
} from "../../domain/evaluation-criteria/evaluation-criterion";
import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";

/**
 * 作成する評価軸。
 * 時刻はUnixミリ秒とし、作成日時・最初のバージョンの適用開始時刻に使う。
 */
export interface NewEvaluationCriterion {
  id: string;
  settings: EvaluationCriterionSettings;
  actorId: string;
  now: number;
}

/**
 * 評価軸の更新。
 * `settings`は更新後の全設定とする。
 * `statusChanged`なら停止・再開した人と日時を、`nextVersionEffectiveAt`があればその適用開始時刻のバージョンを保存する。
 */
export interface EvaluationCriterionUpdate {
  id: string;
  expectedVersion: number;
  settings: EvaluationCriterionSettings;
  actorId: string;
  now: number;
  statusChanged: boolean;
  nextVersionEffectiveAt: number | null;
}

/**
 * 完全削除の結果。
 */
export type EvaluationCriterionDeletion = "DELETED" | "VERSION_CONFLICT" | "IN_USE";

/**
 * 評価軸と、その計算条件のバージョンの保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export interface EvaluationCriterionRepository {
  /**
   * 評価軸を、最新のバージョンの計算条件とともに返す。
   * なければ`null`を返す。
   */
  find(id: string): Promise<EvaluationCriterion | null>;

  /**
   * 本体・Organization・作成者の管理者所属・最初のバージョンと、冪等性の結果を1つの原子処理で保存する。
   */
  create(criterion: NewEvaluationCriterion, result: IdempotencyResult): Promise<void>;

  /**
   * 現在の`version`が`expectedVersion`の場合だけ、設定と必要なバージョンを1つの原子処理で保存し、`version`を1増やす。
   * 保存したかを返す。
   */
  update(update: EvaluationCriterionUpdate): Promise<boolean>;

  /**
   * 現在の`version`が`expectedVersion`の場合だけ、本体（バージョンを含む）・管理者所属・Organizationを1つの原子処理で削除する。
   * Points内の参照（パッケージの全バージョンの構成、交換倍率の両方向など）が残っていれば、何も削除せずに`IN_USE`を返す。
   */
  delete(
    criterion: Pick<EvaluationCriterion, "id" | "organizationId">,
    expectedVersion: number,
  ): Promise<EvaluationCriterionDeletion>;
}
