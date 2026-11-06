/**
 * Better Authが作った表のJSONの列（`text(..., { mode: "json" })`）の値を読む。
 * Better AuthのDrizzle adapterはSQLiteでJSONを扱えない扱いのため、配列やオブジェクトを`JSON.stringify`して渡す。
 * DrizzleのJSONの列がそれをさらにJSONの文字列にして保存するため、Drizzleが戻した文字列をもう一度JSONとして読む。
 * NULLの列は`null`のまま返す。
 * @see ./better-auth-json.test.ts
 */
export function parseBetterAuthJson<T>(value: unknown): T | null {
  return value === null ? null : (JSON.parse(value as string) as T);
}
