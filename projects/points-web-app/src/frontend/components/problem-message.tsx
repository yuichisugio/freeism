import { Alert } from "@heroui/react";

import type { ProblemFieldError } from "../../shared/contracts/problem-details";
import { ApiError } from "../api/api-client";
import { fieldErrorText } from "../i18n/field-errors";
import { formatMessage, type Messages, useMessages } from "../i18n/messages";

/**
 * 失敗の見出しを、表示言語の文言にする。
 * Points独自APIのエラーコードはその説明、コードのない失敗の応答は状態コード、応答のない失敗は通信の失敗とする。
 * Better Authの429のように本文にコードのない429も、回数の制限として示す。
 */
function titleOf(error: unknown, messages: Messages): string {
  if (!(error instanceof ApiError)) return messages.problem.network;
  const code = error.code ?? (error.status === 429 ? "RATE_LIMITED" : null);
  return code === null
    ? formatMessage(messages.problem.unknown, { status: error.status })
    : messages.errorCodes[code];
}

/**
 * 入力エラーの位置を、CSVの行と項目の名前で示す。
 * 項目名は、画面の項目の見出しがあれば見出しにする。
 */
function positionOf(
  { row, field }: ProblemFieldError,
  messages: Messages,
  fieldLabels: Readonly<Record<string, string>>,
): string | null {
  const fieldLabel = field === undefined ? undefined : (fieldLabels[field] ?? field);
  if (row !== undefined && fieldLabel !== undefined) {
    return formatMessage(messages.problem.rowAndField, { row, field: fieldLabel });
  }
  if (row !== undefined) return formatMessage(messages.problem.row, { row });
  return fieldLabel ?? null;
}

/**
 * APIの失敗を、表示言語で示す。
 * エラーコードの説明、入力エラーの行・項目、`Retry-After`の待ち時間、問い合わせに使う通信IDを表示する。
 * 入力エラーの説明は、コードの日英の辞書から表示し、辞書にないコードはAPIが返した英語の説明とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 * @see ./problem-message.test.tsx
 */
export function ProblemMessage({
  error,
  fieldLabels = {},
}: Readonly<{ error: unknown; fieldLabels?: Readonly<Record<string, string>> }>) {
  const messages = useMessages();
  const apiError = error instanceof ApiError ? error : null;
  return (
    <Alert status="danger" role="alert">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>{titleOf(error, messages)}</Alert.Title>
        {apiError !== null && (
          <Alert.Description>
            {apiError.retryAfterSeconds !== null && (
              <p>
                {formatMessage(messages.problem.retryAfter, {
                  seconds: apiError.retryAfterSeconds,
                })}
              </p>
            )}
            {apiError.errors.length > 0 && (
              <ul className="list-disc pl-5">
                {apiError.errors.map((fieldError, index) => {
                  const position = positionOf(fieldError, messages, fieldLabels);
                  const text = fieldErrorText(fieldError, messages);
                  return (
                    // 同じ行・項目の誤りが複数あり得るため、並び順で区別する。
                    // oxlint-disable-next-line react/no-array-index-key
                    <li key={index}>{position === null ? text : `${position}: ${text}`}</li>
                  );
                })}
              </ul>
            )}
            {apiError.requestId !== null && (
              <p className="text-xs">
                {formatMessage(messages.problem.requestId, { requestId: apiError.requestId })}
              </p>
            )}
          </Alert.Description>
        )}
      </Alert.Content>
    </Alert>
  );
}
