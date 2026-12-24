import { Button } from "@heroui/react";
import type { ReactNode } from "react";

import type { InputErrorCode } from "../../shared/contracts/error-codes.ts";
import type { InputError } from "../../shared/contracts/problem-details.ts";
import { ApiError } from "../api/api-client.ts";
import { AuthError } from "../auth/auth-client.ts";
import { formatNumber } from "../i18n/format.ts";
import { useLanguage, useMessages } from "../i18n/language.ts";
import { commonMessages } from "../i18n/messages/common-messages.ts";
import { errorMessages } from "../i18n/messages/error-messages.ts";
import { describeFailure } from "./describe-failure.ts";
import { Notice } from "./notice.tsx";

interface FailureNoticeProps {
  error: Error;
  /** APIの項目名ごとの、画面での名前。配列の要素は`pointPackages`のように、配列の名前で引く。 */
  fieldLabels?: Record<string, string>;
  /** 案内の最後に添える文。 */
  children?: ReactNode;
}

/**
 * APIと認証の失敗の案内。
 * コードの説明に、入力エラーの行と項目・待ち時間・通信IDを添える。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
export function FailureNotice({ error, fieldLabels = {}, children }: FailureNoticeProps) {
  const messages = useMessages(errorMessages);
  const language = useLanguage();
  const apiError = error instanceof ApiError ? error : undefined;
  const retryAfterSeconds =
    error instanceof ApiError || error instanceof AuthError ? error.retryAfterSeconds : null;
  const inputErrors = apiError?.problem?.errors ?? [];
  const describeInput = ({ row, field, code, message, packageTick }: InputError) => {
    const place = [
      row !== undefined && messages.row(row),
      field !== undefined && (fieldLabels[field] ?? fieldLabels[field.split(".")[0]!] ?? field),
    ].filter(Boolean);
    // 新しい版のAPIが足したコードは、辞書にないことがある。
    const description = (messages.input as Partial<Record<InputErrorCode, string>>)[code];
    const text = [...place, description ?? message].join(" / ");
    return packageTick === undefined
      ? text
      : text + messages.packageTick(formatNumber(packageTick));
  };

  return (
    <Notice status="danger">
      <p>{describeFailure(error, language)}</p>
      {inputErrors.length > 0 && (
        <ul className="list-disc pl-5">
          {inputErrors.map((inputError, index) => (
            <li key={index}>{describeInput(inputError)}</li>
          ))}
        </ul>
      )}
      {retryAfterSeconds !== null && <p>{messages.retryAfter(retryAfterSeconds)}</p>}
      {apiError?.requestId && (
        <p className="text-[13px]">
          {messages.requestId}
          <code>{apiError.requestId}</code>
        </p>
      )}
      {children}
    </Notice>
  );
}

/** 取得の失敗。説明と、再読み込みのボタンを表示する。 */
export function LoadFailure({
  error,
  isReloading,
  onReload,
}: {
  error: Error;
  isReloading: boolean;
  onReload: () => void;
}) {
  return (
    <div className="grid justify-items-start gap-3">
      <p>{useMessages(commonMessages).loadFailed}</p>
      <div className="w-full">
        <FailureNotice error={error} />
      </div>
      <Button isPending={isReloading} onPress={onReload} variant="outline">
        {useMessages(errorMessages).reload}
      </Button>
    </div>
  );
}
