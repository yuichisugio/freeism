import { Button } from "@heroui/react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { formatMessage, useMessages } from "../i18n/messages";

/**
 * 一覧の前後のページへの移動。
 * 一覧の応答の`meta`のページ情報から、前後のページがあるときだけ移動できるようにする。
 * 前後のページがどちらもなければ、何も表示しない。
 * 移動先のページは、`onChange`で画面のURLへ書く。
 */
export function PageNavigation({
  meta,
  onChange,
}: Readonly<{
  meta: { page: number; hasPrevious: boolean; hasNext: boolean };
  onChange: (page: number) => void;
}>) {
  const messages = useMessages();
  if (!meta.hasPrevious && !meta.hasNext) return null;
  return (
    <nav
      aria-label={messages.pagination.label}
      className="flex items-center justify-center gap-2 text-muted"
    >
      <Button
        isIconOnly
        variant="ghost"
        aria-label={messages.pagination.previous}
        isDisabled={!meta.hasPrevious}
        onPress={() => onChange(meta.page - 1)}
      >
        <ChevronLeft aria-hidden="true" />
      </Button>
      <span>{formatMessage(messages.pagination.page, { page: meta.page })}</span>
      <Button
        isIconOnly
        variant="ghost"
        aria-label={messages.pagination.next}
        isDisabled={!meta.hasNext}
        onPress={() => onChange(meta.page + 1)}
      >
        <ChevronRight aria-hidden="true" />
      </Button>
    </nav>
  );
}
