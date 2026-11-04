/**
 * D1の外部キー制約の違反による失敗かを判定する。
 * Drizzleは、D1の例外を`cause`に持つ例外で包む。
 */
export function isForeignKeyViolation(error: unknown): boolean {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  return cause instanceof Error && cause.message.includes("FOREIGN KEY constraint failed");
}
