import { useEffect, useId, useRef } from "react";

import type { InputErrorCode } from "../../../shared/contracts/error-codes.ts";
import type { InputError } from "../../../shared/contracts/problem-details.ts";
import { ApiError } from "../../api/api-client.ts";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { errorMessages } from "../../i18n/messages/error-messages.ts";
import { listingMessages } from "../../i18n/messages/listing-messages.ts";
import { DataTable } from "../data-table.tsx";
import { FailureNotice } from "../failure-notice.tsx";
import { Notice } from "../notice.tsx";

/**
 * CSVの検証の失敗。項目の誤りは、全件を行・列・内容の表にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csv出品
 */
export function ImportFailure({
  error,
  isStopped,
}: {
  error: Error;
  /** 確定しようとした後に見つかった失敗か。 */
  isStopped: boolean;
}) {
  const messages = useMessages(listingMessages).csv;
  const inputErrors = error instanceof ApiError ? (error.problem?.errors ?? []) : [];
  return (
    <div className="grid grid-cols-1 gap-3">
      {isStopped && (
        <Notice isAlert status="warning">
          {messages.stopped}
        </Notice>
      )}
      {inputErrors.length > 0 ? (
        <InputErrorTable errors={inputErrors} />
      ) : (
        <FailureNotice error={error} />
      )}
    </div>
  );
}

function InputErrorTable({ errors }: { errors: InputError[] }) {
  const messages = useMessages(listingMessages).csv;
  const { input, packageTick: describeTick } = useMessages(errorMessages);
  const title = messages.errorTitle(formatNumber(errors.length));
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => headingRef.current?.focus(), []);
  return (
    <section aria-labelledby={titleId} className="grid grid-cols-1 gap-2">
      <h2 id={titleId} ref={headingRef} tabIndex={-1}>
        {title}
      </h2>
      <p>{messages.allOrNothing}</p>
      <DataTable
        columns={[
          { label: messages.errorRow, isNumber: true },
          { label: messages.errorColumn },
          { label: messages.content },
        ]}
        label={title}
        rows={errors.map(({ row, field, code, message, packageTick }, index) => ({
          key: String(index),
          cells: [
            row,
            field === "file" ? messages.file : <code key="field">{field}</code>,
            // 新しい版のAPIが足したコードは、辞書にないことがある。
            ((input as Partial<Record<InputErrorCode, string>>)[code] ?? message) +
              (packageTick === undefined ? "" : describeTick(formatNumber(packageTick))),
          ],
        }))}
      />
    </section>
  );
}
