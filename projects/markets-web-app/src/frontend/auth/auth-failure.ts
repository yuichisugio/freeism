import { en, ja } from "@better-auth/i18n/locales";

import type { Language } from "../i18n/language.ts";
import type { AuthError } from "./auth-client.ts";

/** 認証元から戻った後の失敗の分け方。 */
export type AuthFailureKind =
  | "denied"
  | "interrupted"
  | "connection"
  | "linkedToOther"
  | "banned"
  | "failed";

const KINDS_BY_CODE = new Map<string, AuthFailureKind>([
  ["access_denied", "denied"],
  ["payload_expired", "interrupted"],
  ["provider_mismatch", "interrupted"],
  ["invalid_payload", "interrupted"],
  ["invalid_callback_request", "interrupted"],
  ["unable_to_get_user_info", "connection"],
  ["temporarily_unavailable", "connection"],
  ["account_already_linked_to_different_user", "linkedToOther"],
  ["BANNED_USER", "banned"],
]);

/**
 * 認証元から戻ったURLの`error`を、案内の種類に分ける。
 * ログイン・ログイン手段の追加・Points連携・Accounts連携で、同じ分け方を使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 */
export function classifyAuthFailure(code: string): AuthFailureKind {
  // `state_not_found`・`state_mismatch`など、手続きの状態を確かめられなかった失敗。
  if (code.startsWith("state_")) return "interrupted";
  return KINDS_BY_CODE.get(code) ?? "failed";
}

/**
 * Better Authの応答の失敗を、表示言語で説明する。
 * 言語を切り替えたときも翻訳し直せるように、コードから公式の辞書を引く。
 * 辞書にないコードは、応答のメッセージを使う。
 */
export function translateAuthError(
  { code, message }: AuthError,
  language: Language,
): string | undefined {
  const dictionary: Partial<Record<string, string>> = { ja, en }[language];
  return (code && dictionary[code]) || message || undefined;
}
