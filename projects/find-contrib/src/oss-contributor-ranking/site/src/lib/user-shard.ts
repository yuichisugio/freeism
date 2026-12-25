/**
 * GitHub名から、本人の結果が入っている分割ファイルを引く。
 * 書き出し（Node）とサイト（ブラウザ）の両方で使う。
 * @see ../../../../../docs/specification/v0.2/main.ja.md 検索の仕組み
 * @see ./user-shard.test.ts
 */
import type { UserResult, UserShard } from "./data.ts";

/**
 * 入力された名前やプロフィールのURLを、小文字のGitHub名にする。
 * URLの?と#より後ろは除く。
 */
export function normalizeLogin(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//, "")
    .replace(/^@/, "")
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "");
}

/**
 * 小文字にしたGitHub名のSHA-256の先頭3桁（16進数）を、分割番号にする。
 * 引数は、normalizeLoginが受け付ける形でよい。
 */
export async function shardOf(login: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalizeLogin(login)));
  const [first, second] = new Uint8Array(digest);

  return ((first! << 4) | (second! >> 4)).toString(16).padStart(3, "0");
}

/** 分割ファイルから、本人の結果を引く。 */
export function findUser(shard: UserShard, login: string): UserResult | null {
  const name = normalizeLogin(login);
  // constructorのような、オブジェクトが初めから持つ名前を、本人の結果としない。
  return Object.hasOwn(shard, name) ? shard[name]! : null;
}
