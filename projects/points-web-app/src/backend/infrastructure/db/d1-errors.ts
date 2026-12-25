/**
 * D1の外部キー制約の違反による失敗かを判定する。
 */
export function isForeignKeyViolation(error: unknown): boolean {
  return d1ErrorMessageOf(error).includes("FOREIGN KEY constraint failed");
}

/**
 * 一意制約・一意索引の違反による失敗かを判定する。
 * `columns`（`table.column, table.column`）を渡すと、その列の組の違反に限る。
 */
export function isUniqueViolation(error: unknown, columns = ""): boolean {
  return d1ErrorMessageOf(error).includes(
    `UNIQUE constraint failed${columns === "" ? "" : `: ${columns}`}`,
  );
}

/**
 * 指定した列（`table.column`）のNOT NULL制約の違反による失敗かを判定する。
 * 確定の前提が崩れたときに値をNULLにしてbatch全体を取り消す文の、失敗の理由を見分けるために使う。
 */
export function isNotNullViolation(error: unknown, column: string): boolean {
  return d1ErrorMessageOf(error).includes(`NOT NULL constraint failed: ${column}`);
}

// --------------------------------------------------

/**
 * D1の例外の文言を返す。
 * Drizzleは、D1の例外を`cause`に持つ例外で包む。
 */
function d1ErrorMessageOf(error: unknown): string {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  return cause instanceof Error ? cause.message : "";
}
