import type BigNumber from "bignumber.js";

import type { EvaluationCriterionStatus } from "../../domain/evaluation-criteria/evaluation-criterion";
import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";
import type {
  PointPackage,
  PointPackageComponent,
  PointPackageSettings,
  PointPackageStatus,
} from "../../domain/point-packages/point-package";
import type { PointPackageVersionSource } from "../../domain/point-packages/point-package-expansion";

/**
 * 作成するパッケージ。
 * 構成の割合は正規化済みとする。
 * 時刻はUnixミリ秒とし、作成日時・最初のバージョンの適用開始時刻に使う。
 */
export interface NewPointPackage {
  id: string;
  settings: PointPackageSettings;
  actorId: string;
  now: number;
}

/**
 * 構成と利用状態の、バージョンへの反映のしかた。
 * `NEW_VERSION`は`effectiveAt`の新しいバージョンを足し、`REORDER`は最新のバージョンの表示順だけを書き換える。
 * 構成も利用状態も変わらなければ`null`とする。
 */
export type PointPackageCompositionChange =
  | { kind: "NEW_VERSION"; effectiveAt: number }
  | { kind: "REORDER"; versionId: string }
  | null;

/**
 * パッケージの更新。
 * `settings`は更新後の全設定と全構成とする。
 * `statusChanged`なら、共同管理者と関係ユーザーへ状態の変更を通知する。
 */
export interface PointPackageUpdate {
  id: string;
  expectedVersion: number;
  settings: PointPackageSettings;
  actorId: string;
  now: number;
  statusChanged: boolean;
  compositionChange: PointPackageCompositionChange;
}

/**
 * 完全削除の結果。
 */
export type PointPackageDeletion = "DELETED" | "VERSION_CONFLICT" | "IN_USE";

/**
 * 完全削除するパッケージ。
 * 通知の名前と受信者を、削除する直前の設定で決めるため、公開の設定も持つ。
 */
export type PointPackageDeletionTarget = Pick<
  PointPackage,
  "id" | "organizationId" | "name" | "isPublic"
>;

/**
 * まとめて確定する、パッケージの1件の変更。
 * 削除の`now`は、通知の日時とする。
 */
export type PointPackageChange =
  | { action: "CREATE"; pointPackage: NewPointPackage }
  | { action: "UPDATE"; update: PointPackageUpdate }
  | {
      action: "DELETE";
      pointPackage: PointPackageDeletionTarget;
      expectedVersion: number;
      now: number;
    };

/**
 * まとめての変更の結果。
 */
export type PointPackageChangesOutcome = "APPLIED" | "VERSION_CONFLICT" | "IN_USE";

/**
 * 最新のバージョンの構成と、操作者の管理権限を持つパッケージ。
 * `manageable`は、操作者がそのパッケージの管理者か`appAdmin`かを表す。
 */
export interface ManagedPointPackage extends PointPackage {
  manageable: boolean;
}

/**
 * 構成要素として指定された評価軸・パッケージの、現在の情報と閲覧者の管理権限。
 * `manageable`は、閲覧者がその要素の管理者か`appAdmin`かを表す。
 * 評価軸は、最新のバージョンの最小単位と、即決価格の許可も持つ。
 */
export type ComponentTarget =
  | {
      type: "AXIS";
      id: string;
      name: string;
      status: EvaluationCriterionStatus;
      isPublic: boolean;
      manageable: boolean;
      minimumUnit: BigNumber;
      buyNowEnabled: boolean;
    }
  | {
      type: "PACKAGE";
      id: string;
      name: string;
      status: PointPackageStatus;
      isPublic: boolean;
      manageable: boolean;
    };

/**
 * パッケージと、その構成のバージョンの保存先。
 * 子パッケージの展開に使う、バージョンと構成の読み出しも持つ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export interface PointPackageRepository extends PointPackageVersionSource {
  /**
   * パッケージを、最新のバージョンの構成（表示順）とともに返す。
   * なければ`null`を返す。
   */
  find(id: string): Promise<PointPackage | null>;

  /**
   * 指定したパッケージを、最新のバージョンの構成（表示順）と操作者の管理権限とともに、IDを鍵として返す。
   * 存在しないパッケージは含めない。
   */
  findManyForActor(
    ids: readonly string[],
    actorId: string,
  ): Promise<Map<string, ManagedPointPackage>>;

  /**
   * 指定した構成要素のうち、存在するものの情報を、`componentKeyOf`のキーで返す。
   * 未ログインの閲覧者は`viewerId`を`null`とし、どの要素も管理できないものとする。
   */
  findComponentTargets(
    viewerId: string | null,
    components: readonly Pick<PointPackageComponent, "type" | "id">[],
  ): Promise<Map<string, ComponentTarget>>;

  /**
   * 本体・Organization・作成者の管理者所属・最初のバージョンと構成・冪等性の結果を1つの原子処理で保存する。
   */
  create(pointPackage: NewPointPackage, result: IdempotencyResult): Promise<void>;

  /**
   * 現在の`version`が`expectedVersion`の場合だけ、設定と構成の変更を1つの原子処理で保存し、`version`を1増やす。
   * 保存したかを返す。
   */
  update(update: PointPackageUpdate): Promise<boolean>;

  /**
   * 現在の`version`が`expectedVersion`の場合だけ、本体（バージョンと構成を含む）・管理者所属・Organizationを1つの原子処理で削除する。
   * 同じ原子処理で、削除する直前の共同管理者と関係ユーザーへ削除を通知する。
   * 他のパッケージの全バージョンの構成や、本人設定の全バージョンから参照されていれば、何も削除・通知せずに`IN_USE`を返す。
   * `now`は通知の日時とする。
   */
  delete(
    pointPackage: PointPackageDeletionTarget,
    expectedVersion: number,
    now: number,
  ): Promise<PointPackageDeletion>;

  /**
   * 作成・更新・完全削除と冪等性の結果を、作成・更新・削除と同じ保存内容（通知を含む）で1つの原子処理に確定する。
   * 更新・削除の対象の`version`が`expectedVersion`と違えば何も保存せずに`VERSION_CONFLICT`を返す。
   * 削除するパッケージが参照されていれば、何も保存せずに`IN_USE`を返す。
   */
  applyChanges(
    changes: readonly PointPackageChange[],
    result: IdempotencyResult,
  ): Promise<PointPackageChangesOutcome>;
}
