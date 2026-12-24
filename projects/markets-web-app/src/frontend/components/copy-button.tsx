import { Button } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import type { ReactNode } from "react";

import { useMessages } from "../i18n/language.ts";
import { copyMessages } from "../i18n/messages/copy-messages.ts";

/**
 * 文字列をクリップボードへコピーするボタン。結果を、ボタンの隣に示す。
 * @example <CopyButton text={url}>URLをコピー</CopyButton>
 */
export function CopyButton({ text, children }: { text: string; children: ReactNode }) {
  const messages = useMessages(copyMessages);
  const copy = useMutation({ mutationFn: () => navigator.clipboard.writeText(text) });
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
      <Button onPress={() => copy.mutate()} size="sm" variant="outline">
        <Copy aria-hidden="true" />
        {children}
      </Button>
      <output className="text-[13px]">
        {copy.isSuccess && messages.copied}
        {copy.isError && messages.failed}
      </output>
    </span>
  );
}
