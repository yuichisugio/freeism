import { Button } from "@heroui/react";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef } from "react";

import { ConnectionError } from "../api/api-client.ts";
import { useMessages } from "../i18n/language.ts";
import { commonMessages } from "../i18n/messages/common-messages.ts";
import type { Confirmation } from "../query/use-confirmation.ts";
import { FailureNotice } from "./failure-notice.tsx";
import { Notice } from "./notice.tsx";

/**
 * 画面の中に表示する、確定の前の確認。
 * 表示したら見出しへ、入力に戻ったら押したボタンへ、フォーカスを移す。
 * 戻ったときの入力とフォーカスを保つため、フォームは消さずに`hidden`で隠す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#入力フォーム表示補助
 */
export function ConfirmPanel({
  confirmation: { review, error, isConfirming, confirm, close },
  title,
  confirmLabel,
  isDanger = false,
  fieldLabels,
  failureAction,
  children,
}: {
  confirmation: Pick<Confirmation, "error" | "isConfirming" | "confirm" | "close"> & {
    review: { isChanged: boolean } | null;
  };
  title?: string;
  confirmLabel?: string;
  /** 元に戻せない操作では、確定のボタンを危険の色にする。 */
  isDanger?: boolean;
  fieldLabels?: Record<string, string>;
  /** 失敗の案内の下に置く、次の操作。連携の画面へのリンクなどに使う。 */
  failureAction?: ReactNode;
  children: ReactNode;
}) {
  const messages = useMessages(commonMessages).review;
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const triggerRef = useRef<Element | null>(null);
  useLayoutEffect(() => {
    triggerRef.current = document.activeElement;
    headingRef.current?.focus();
  }, []);
  useEffect(
    () => () => {
      if (triggerRef.current instanceof HTMLElement) triggerRef.current.focus();
    },
    [],
  );

  return (
    <section aria-labelledby={titleId} className="grid gap-4">
      <h2 id={titleId} ref={headingRef} tabIndex={-1}>
        {title ?? messages.title}
      </h2>
      {review?.isChanged && (
        <Notice isAlert status="warning">
          {messages.changed}
        </Notice>
      )}
      <div>{children}</div>
      {error && (
        <FailureNotice error={error} fieldLabels={fieldLabels}>
          {error instanceof ConnectionError && <p>{messages.mayBeAccepted}</p>}
        </FailureNotice>
      )}
      {error && failureAction}
      <div className="flex flex-wrap gap-2">
        <Button isDisabled={isConfirming} onPress={close} variant="outline">
          {messages.backToInput}
        </Button>
        <Button
          isPending={isConfirming}
          onPress={confirm}
          variant={isDanger ? "danger" : "primary"}
        >
          {confirmLabel ?? messages.confirm}
        </Button>
      </div>
    </section>
  );
}
