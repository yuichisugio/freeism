import { Button } from "@heroui/react";
import { Check, Copy } from "lucide-react";
import { useState } from "react";

import { useMessages } from "../i18n/messages";

/**
 * 値をクリップボードへコピーするボタン。
 * コピーできたら、ボタンの表示をコピー済みに変える。
 * コピーできなかった場合は、ボタンの表示で失敗を知らせる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#評価軸のプロフィール画面
 */
export function CopyButton({ value, label }: Readonly<{ value: string; label: string }>) {
  const messages = useMessages();
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setResult("copied");
    } catch {
      setResult("failed");
    }
  };
  return (
    <Button variant="tertiary" size="sm" onPress={() => void copy()}>
      {result === "copied" ? (
        <Check aria-hidden="true" size={14} />
      ) : (
        <Copy aria-hidden="true" size={14} />
      )}
      {result === null ? label : result === "copied" ? messages.copy.copied : messages.copy.failed}
    </Button>
  );
}
