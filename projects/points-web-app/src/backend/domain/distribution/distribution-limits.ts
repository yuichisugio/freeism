/**
 * 1回の分配・訂正の確定に含める、受取段階（`DISTRIBUTION_CREDIT`の行）の上限。
 * 待ち額への割当も1つの受取段階として数え、引き落とし・不成立の行は数えない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
export const COMMIT_UNIT_RECEIPT_STAGE_LIMIT = 1_000;

/**
 * 1回のWorkerの実行で使うD1の呼び出し（文の実行と`batch()`をそれぞれ1回）の上限。
 * 届きそうなら、後続の分配・訂正を止めて未完了を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
export const D1_CALL_LIMIT_PER_WORKER_INVOCATION = 40;
