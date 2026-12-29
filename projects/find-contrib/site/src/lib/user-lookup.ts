/**
 * 個人の結果の取得。
 * @see ../../../docs/specification/v0.2/main.ja.md ページ
 * @see ./user-lookup.test.ts
 */
import type { UserResult, UserShard } from "./data.ts";
import { findUser, normalizeLogin, shardOf } from "./user-shard.ts";

/**
 * URLの#の後ろから、GitHub名を取り出す。
 * 復号できない文字列は、そのまま名前として扱う。
 */
export function loginFromHash(hash: string): string {
  const encoded = hash.slice(1);
  try {
    return normalizeLogin(decodeURIComponent(encoded));
  } catch {
    return normalizeLogin(encoded);
  }
}

/**
 * site/public/data/の1ファイルを取得する。
 * @throws 通信に失敗したか、ファイルを取得できないとき。
 */
export async function fetchData<T>(path: string): Promise<T> {
  const response = await fetch(`/data/${path}`);
  if (!response.ok) throw new Error(`結果を取得できません：${response.status}`);

  return (await response.json()) as T;
}

/**
 * 本人の結果が入っている1ファイルだけを取得する。
 * 対象のOSSでの活動が見つからなければnullを返す。
 * @throws 通信に失敗したか、ファイルを取得できないとき。
 */
export const fetchUser = async (login: string): Promise<UserResult | null> =>
  findUser(await fetchData<UserShard>(`users/${await shardOf(login)}.json`), login);
