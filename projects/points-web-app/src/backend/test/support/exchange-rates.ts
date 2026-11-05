import { env } from "cloudflare:workers";

/**
 * 交換倍率の行を、標準の処理を通さずにD1へ入れる。
 * 指定しない倍率は1、状態は`ACTIVE`、`version`は1にする。
 */
export async function insertExchangeRate(
  sourceId: string,
  targetId: string,
  { multiplier = "1", status = "ACTIVE", version = 1 } = {},
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO exchange_rate
      (source_evaluation_criterion_id, target_evaluation_criterion_id, multiplier, status, version, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 0, 0)`,
  )
    .bind(sourceId, targetId, multiplier, status, version)
    .run();
}
