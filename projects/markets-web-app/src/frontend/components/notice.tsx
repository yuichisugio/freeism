import { Alert } from "@heroui/react";
import { type ReactNode, useEffect, useRef } from "react";

interface NoticeProps {
  status: "success" | "warning" | "danger";
  /** 表示したことを、すぐに読み上げるか。表示中の画面へ後から足す注意で付ける。失敗は、省いても読み上げる。 */
  isAlert?: boolean;
  /** 表示したときにフォーカスを移すか。押したボタンがなくなる、完了の案内で付ける。 */
  isFocused?: boolean;
  children: ReactNode;
}

/**
 * 完了・注意・失敗の案内。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#入力フォーム表示補助
 */
export function Notice({
  status,
  isAlert = status === "danger",
  isFocused = false,
  children,
}: NoticeProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isFocused) ref.current?.focus();
  }, [isFocused]);

  return (
    <Alert
      ref={ref}
      role={isAlert ? "alert" : isFocused ? "status" : undefined}
      status={status}
      tabIndex={-1}
    >
      <Alert.Indicator />
      <Alert.Content className="grid gap-1 wrap-anywhere">{children}</Alert.Content>
    </Alert>
  );
}
