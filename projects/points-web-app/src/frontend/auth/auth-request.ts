import { authApiErrorOf } from "../api/api-client";

/**
 * Better Authのクライアントの呼び出しの結果。
 * 成功は`error`を`null`とし、失敗は状態コードと失敗の本文の項目を`error`に持つ。
 */
type AuthResult = { data: unknown; error: { status: number } | null };

/**
 * Better Authの標準の経路を呼んだ結果から、成功の内容を返す。
 * 失敗は`ApiError`として投げ、Points独自APIの失敗と同じ表示と、`403 ACCOUNT_CLOSED`での再開の案内を使う。
 * 通信の失敗は、Better Authのクライアントの例外のまま投げる。
 * @see ../api/api-client.ts
 */
export async function authRequest<TResult extends AuthResult>(
  result: Promise<TResult>,
): Promise<Extract<TResult, { error: null }>["data"]> {
  const response = await result;
  if (response.error !== null) throw authApiErrorOf(response.error);
  // 失敗を除いた結果は、Better Authのクライアントの成功の型とする。
  return response.data as Extract<TResult, { error: null }>["data"];
}
