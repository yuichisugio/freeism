import type {
  LedgerChainEntry,
  PointHistoryKind,
  PointHistoryRow,
} from "../../domain/points/point-history";

/**
 * 実行単位の並び順の位置。
 * 新しい順の読み出しで、この位置より後（古い側）の実行単位から読むために使う。
 */
export interface PointHistoryCursor {
  createdAt: number;
  originLedgerEntryId: string;
  kind: PointHistoryKind;
  isCorrection: boolean;
}

/**
 * 履歴の1ページを読む条件。
 * 本人の取得（`isOwner`）では全部の行を、公開の取得では公開した評価軸・金額に当たる行だけを対象にする。
 * `after`を指定すると、その位置より後の実行単位から読む。
 * `offset`・`limit`は、実行単位の件数で数える。
 */
export interface PointHistoryQuery {
  userId: string;
  isOwner: boolean;
  kind?: PointHistoryKind;
  evaluationCriterionId?: string;
  firstLedgerEntryId?: string;
  after?: PointHistoryCursor;
  offset: number;
  limit: number;
}

/**
 * 利用者の履歴の読み出し。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1usersuseridhistory
 */
export interface PointHistoryRepository {
  /**
   * 本人に反映済みの行を実行単位にまとめ、新しい順に`offset`から`limit`件の実行単位の行を返す。
   * 行は実行単位の順に並べ、同じ実行単位の中は評価軸ID・行IDの順とする。
   * 評価軸の絞り込みは、その評価軸の行を含む実行単位を選び、実行単位のほかの評価軸の行も返す。
   * 増減対象の初回履歴IDの絞り込みは、その増減対象の行を含む実行単位を選ぶ。
   */
  listRows(query: PointHistoryQuery): Promise<PointHistoryRow[]>;

  /**
   * 指定した増減対象の全行を返す。
   */
  listChains(targetLedgerEntryIds: readonly string[]): Promise<LedgerChainEntry[]>;
}
