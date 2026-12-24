/** 時系列で集計する出来事。 */
export type MetricEvent =
  /** オークションの開始の遅延。 */
  | "AUCTION_START_DELAY"
  /** オークションの終了の遅延。 */
  | "AUCTION_CLOSE_DELAY"
  /** WebSocketの欠落による再同期。 */
  | "WEBSOCKET_RESYNC"
  /** 精算の試行とその結果。 */
  | "SETTLEMENT"
  /** 停滞した精算。 */
  | "SETTLEMENT_STALLED"
  /** 期限切れで終わった精算。 */
  | "SETTLEMENT_EXPIRED";

/**
 * 集計用のデータポイント。
 * 個別の対象のIDは入れない。
 */
export interface MetricPoint {
  event: MetricEvent;
  /** 結果かエラーコード。 */
  outcome?: string;
  /** 対象の業務状態。 */
  resourceStatus?: string;
  count?: number;
  durationMs?: number;
  delaySeconds?: number;
  attempt?: number;
}

/**
 * 運用のメトリクスを書き込む。
 * 書き込みの成否を、業務処理の成否の根拠にしない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ログとメトリクス
 */
export interface Metrics {
  record(point: MetricPoint): void;
}
