import { Alert, cardVariants } from "@heroui/react";
import { type ReactNode, useEffect, useId, useRef } from "react";

import { useMessages } from "../i18n/messages";

/**
 * 確定・保存の前の、画面の中の確認の枠。
 * 表示したときに見出しへフォーカスを移し、確認が開いたことをキーボードとスクリーンリーダーに伝える。
 * 見出しは、画面の上に固定したヘッダーに隠れない位置までスクロールする。
 * 枠には見出しで名前を付け、`actions`（修正・確定のボタン）を末尾の右に並べる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#入力フォーム表示補助
 * @see ../routes/settings/exchange.test.tsx
 */
export function ConfirmationPanel({
  actions,
  children,
}: Readonly<{ actions: ReactNode; children: ReactNode }>) {
  const messages = useMessages();
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => headingRef.current?.focus(), []);
  return (
    <section aria-labelledby={headingId} className={cardVariants().base()}>
      <h2
        id={headingId}
        ref={headingRef}
        tabIndex={-1}
        className="scroll-mt-20 font-semibold outline-none"
      >
        {messages.form.confirmTitle}
      </h2>
      {children}
      <FormActions>{actions}</FormActions>
    </section>
  );
}

/**
 * フォームと確認の末尾の操作。
 * 右に寄せ、スマートフォンの幅では横幅いっぱいに並べる。
 */
export function FormActions({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="flex flex-wrap justify-end gap-2 max-md:*:flex-1">{children}</div>;
}

/**
 * 確定・保存の完了の案内。
 * 表示したときに案内へフォーカスを移し、完了を読み上げさせる。
 * 次の操作を始めるときに呼び出し側で外し、次の完了でもう一度表示する。
 */
export function CompletionNotice({
  title,
  children,
}: Readonly<{ title: string; children?: ReactNode }>) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <Alert ref={ref} tabIndex={-1} status="success" className="outline-none">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>{title}</Alert.Title>
        {children !== undefined && <Alert.Description>{children}</Alert.Description>}
      </Alert.Content>
    </Alert>
  );
}

/**
 * 表示中の画面へ後から足す注意の案内。
 * `role="alert"`で、表示したときに読み上げさせる。
 */
export function WarningNotice({
  title,
  children,
}: Readonly<{ title: string; children?: ReactNode }>) {
  return (
    <Alert role="alert" status="warning">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>{title}</Alert.Title>
        {children !== undefined && <Alert.Description>{children}</Alert.Description>}
      </Alert.Content>
    </Alert>
  );
}
