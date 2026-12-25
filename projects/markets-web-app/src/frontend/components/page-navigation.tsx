import { Pagination } from "@heroui/react";

import type { PageResponse } from "../../shared/contracts/responses.ts";
import { formatNumber } from "../i18n/format.ts";
import { useMessages } from "../i18n/language.ts";
import { commonMessages } from "../i18n/messages/common-messages.ts";

/**
 * 一覧のページ送り。1ページに収まる一覧では、表示しない。
 * スクロールの位置を保つため、`onChange`では`resetScroll: false`でURLのページを変える。
 * @example
 * <PageNavigation meta={data.meta} onChange={(page) =>
 *   void navigate({ search: (previous) => ({ ...previous, page }), resetScroll: false })} />
 */
export function PageNavigation({
  meta: { page, hasPrevious, hasNext },
  onChange,
}: {
  meta: Pick<PageResponse<unknown>["meta"], "page" | "hasPrevious" | "hasNext">;
  onChange: (page: number) => void;
}) {
  const { pagination } = useMessages(commonMessages);
  if (!hasPrevious && !hasNext) return null;
  return (
    <Pagination aria-label={pagination.label} className="mt-4 justify-center">
      <Pagination.Content>
        <Pagination.Item>
          <Pagination.Previous isDisabled={!hasPrevious} onPress={() => onChange(page - 1)}>
            <Pagination.PreviousIcon />
            {pagination.previous}
          </Pagination.Previous>
        </Pagination.Item>
        <Pagination.Item aria-live="polite" className="px-2 tabular-nums">
          {pagination.current(formatNumber(page))}
        </Pagination.Item>
        <Pagination.Item>
          <Pagination.Next isDisabled={!hasNext} onPress={() => onChange(page + 1)}>
            {pagination.next}
            <Pagination.NextIcon />
          </Pagination.Next>
        </Pagination.Item>
      </Pagination.Content>
    </Pagination>
  );
}
