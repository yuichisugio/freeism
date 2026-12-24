import type { Metrics } from "../../usecases/ports/metrics.ts";

/**
 * メトリクスを、Analytics Engineのデータセットへ書き込む。
 * 列の並びはSQL APIのクエリが位置で参照するため、変えるときはクエリも直す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ログとメトリクス
 */
export function createMetrics(
  dataset: AnalyticsEngineDataset,
  environment: Env["APP_ENV"],
): Metrics {
  return {
    record: ({
      event,
      outcome = "",
      resourceStatus = "",
      count = 1,
      durationMs = 0,
      delaySeconds = 0,
      attempt = 0,
    }) =>
      dataset.writeDataPoint({
        indexes: [event],
        blobs: [event, "markets", environment, outcome, resourceStatus],
        doubles: [count, durationMs, delaySeconds, attempt],
      }),
  };
}
