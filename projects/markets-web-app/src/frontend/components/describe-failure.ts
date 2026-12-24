import { ApiError } from "../api/api-client.ts";
import { AuthError } from "../auth/auth-client.ts";
import { translateAuthError } from "../auth/auth-failure.ts";
import type { Language } from "../i18n/language.ts";
import { errorMessages } from "../i18n/messages/error-messages.ts";

/**
 * 失敗を、表示言語の1文で説明する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
export function describeFailure(error: Error, language: Language): string {
  const messages = errorMessages[language];
  if (error instanceof ApiError) {
    // 新しい版のAPIが足したコードは、辞書にないことがある。
    const description = error.code && (messages.api as Partial<typeof messages.api>)[error.code];
    return description ?? messages.unknown(error.status);
  }
  if (error instanceof AuthError) {
    // 回数制限の応答は、コードを持たないことがある。
    if (error.status === 429) return messages.api.RATE_LIMITED;
    // Markets独自のコードは、Better Authの辞書にない。
    if (error.code === "DEPENDENCY_UNAVAILABLE") return messages.api.DEPENDENCY_UNAVAILABLE;
    return translateAuthError(error, language) ?? messages.unknown(error.status);
  }
  return messages.connection;
}
