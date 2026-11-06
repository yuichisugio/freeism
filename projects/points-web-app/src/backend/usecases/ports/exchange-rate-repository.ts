import type {
  ExchangeRate,
  ExchangeRateChange,
  ExchangeRateDirection,
  ExchangeRatePair,
} from "../../domain/exchange-rates/exchange-rate";
import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";

/**
 * 交換倍率の一覧と変更で使う、評価軸の表示と閲覧者の権限。
 * `manageable`は、閲覧者がその軸の管理者か`appAdmin`かを表す。
 */
export interface ExchangeRateCriterion {
  id: string;
  name: string;
  isPublic: boolean;
  exchangeEnabled: boolean;
  manageable: boolean;
}

/**
 * 一覧の1件の交換倍率と、両方の軸。
 */
export interface ExchangeRateListing extends ExchangeRate {
  source: ExchangeRateCriterion;
  target: ExchangeRateCriterion;
}

/**
 * 交換倍率の保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export interface ExchangeRateRepository {
  /**
   * 指定した評価軸を、IDを鍵として返す。
   * 存在しない軸は含めない。
   * 未ログインの閲覧者は`viewerId`を`null`とし、どの軸も管理できないものとする。
   */
  findCriteria(
    ids: readonly string[],
    viewerId: string | null,
  ): Promise<Map<string, ExchangeRateCriterion>>;

  /**
   * 指定した方向のうち、保存済みの交換倍率を返す。
   */
  findRates(pairs: readonly ExchangeRatePair[]): Promise<ExchangeRate[]>;

  /**
   * 指定した軸を交換元または交換先とし、両方の軸を閲覧者が閲覧できる交換倍率を返す。
   * 閲覧できる軸は、公開の軸と、閲覧者が管理できる軸とする。
   * `direction`を指定すると、指定した軸が交換元（`SOURCE`）または交換先（`TARGET`）の設定だけを返す。
   * 相手の軸の名前・IDの順に並べ、同じ相手では指定した軸が交換元の方向を先にする。
   */
  listByCriterion(
    evaluationCriterionId: string,
    viewerId: string | null,
    query: { direction?: ExchangeRateDirection; offset: number; limit: number },
  ): Promise<ExchangeRateListing[]>;

  /**
   * 全部の変更を1つの原子処理で確定し、成功した`SAVE`の`version`を1増やす（新規作成は1とする）。
   * `result`を渡せば、冪等性の結果も同じ原子処理で保存する。
   * どれかの`expectedVersion`が確定の時点の値と違えば何も保存せず、`false`を返す。
   */
  apply(
    changes: readonly ExchangeRateChange[],
    now: number,
    result?: IdempotencyResult,
  ): Promise<boolean>;
}
