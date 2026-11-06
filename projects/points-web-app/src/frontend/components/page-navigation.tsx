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
    <nav aria-label={messages.pagination.label} className="mt-4 flex items-center gap-2">
      <Button
        variant="secondary"
        size="sm"
        isDisabled={!meta.hasPrevious}
        onPress={() => onChange(meta.page - 1)}
      >
        <ChevronLeft aria-hidden="true" size={16} />
        {messages.pagination.previous}
      </Button>
      <span className="text-sm">
        {formatMessage(messages.pagination.page, { page: meta.page })}
      </span>
      <Button
        variant="secondary"
        size="sm"
        isDisabled={!meta.hasNext}
        onPress={() => onChange(meta.page + 1)}
      >
        {messages.pagination.next}
        <ChevronRight aria-hidden="true" size={16} />
      </Button>
    </nav>
  );
}
