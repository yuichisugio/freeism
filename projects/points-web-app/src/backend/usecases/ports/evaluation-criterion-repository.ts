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
 * 完全削除する評価軸。
 * 通知の名前と受信者を、削除する直前の設定で決めるため、公開の設定も持つ。
 */
export type EvaluationCriterionDeletionTarget = Pick<
  EvaluationCriterion,
  "id" | "organizationId" | "name" | "isPublic"
>;

/**
 * まとめて確定する、評価軸の1件の変更。
 * 削除の`now`は、通知の日時とする。
 */
export type EvaluationCriterionChange =
  | { action: "CREATE"; criterion: NewEvaluationCriterion }
  | { action: "UPDATE"; update: EvaluationCriterionUpdate }
  | {
      action: "DELETE";
      criterion: EvaluationCriterionDeletionTarget;
      expectedVersion: number;
      now: number;
    };

/**
 * まとめての変更の結果。
 */
export type EvaluationCriterionChangesOutcome = "APPLIED" | "VERSION_CONFLICT" | "IN_USE";

/**
 * 最新の設定と、操作者の管理権限を持つ評価軸。
 * `manageable`は、操作者がその軸の管理者か`appAdmin`かを表す。
 */
export interface ManagedEvaluationCriterion extends EvaluationCriterion {
  manageable: boolean;
}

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
   * 指定した評価軸を、最新のバージョンの計算条件と操作者の管理権限とともに、IDを鍵として返す。
   * 存在しない軸は含めない。
   */
  findManyForActor(
    ids: readonly string[],
    actorId: string,
  ): Promise<Map<string, ManagedEvaluationCriterion>>;

  /**
   * 本体・Organization・作成者の管理者所属・最初のバージョンと、冪等性の結果を1つの原子処理で保存する。
   */
  create(criterion: NewEvaluationCriterion, result: IdempotencyResult): Promise<void>;

  /**
   * 現在の`version`が`expectedVersion`の場合だけ、設定と必要なバージョンを1つの原子処理で保存し、`version`を1増やす。
   * 利用状態を変えた場合は、同じ原子処理で共同管理者と関係ユーザーへ状態の変更を通知する。
   * 保存したかを返す。
   */
  update(update: EvaluationCriterionUpdate): Promise<boolean>;

  /**
   * 現在の`version`が`expectedVersion`の場合だけ、本体（バージョンを含む）・管理者所属・Organizationを1つの原子処理で削除する。
   * 同じ原子処理で、削除する直前の共同管理者と関係ユーザーへ削除を通知する。
   * Points内の参照（パッケージの全バージョンの構成、交換倍率の両方向など）が残っていれば、何も削除・通知せずに`IN_USE`を返す。
   * `now`は通知の日時とする。
   */
  delete(
    criterion: EvaluationCriterionDeletionTarget,
    expectedVersion: number,
    now: number,
  ): Promise<EvaluationCriterionDeletion>;

  /**
   * 作成・更新・完全削除と冪等性の結果を、作成・更新・削除と同じ保存内容（通知を含む）で1つの原子処理に確定する。
   * 更新・削除の対象の`version`が`expectedVersion`と違えば何も保存せずに`VERSION_CONFLICT`を返す。
   * 削除する評価軸がPoints内で参照されていれば、何も保存せずに`IN_USE`を返す。
   */
  applyChanges(
    changes: readonly EvaluationCriterionChange[],
    result: IdempotencyResult,
  ): Promise<EvaluationCriterionChangesOutcome>;
}
