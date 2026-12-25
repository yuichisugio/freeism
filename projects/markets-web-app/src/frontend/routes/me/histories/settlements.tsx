import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import * as v from "valibot";

import type { SettlementSummary } from "../../../../shared/contracts/settlements.ts";
import { HistoryHeading } from "../../../components/histories/history-heading.tsx";
import { SettlementCard } from "../../../components/histories/settlement-card.tsx";
import { PagedResult } from "../../../components/paged-result.tsx";
import { useMessages } from "../../../i18n/language.ts";
import { historyMessages } from "../../../i18n/messages/history-messages.ts";
import { layoutMessages } from "../../../i18n/messages/layout-messages.ts";
import { pageQuery } from "../../../query/api-query.ts";
import { searchPage } from "../../../search-params.ts";

export const Route = createFileRoute("/me/histories/settlements")({
  staticData: { access: "user" },
  validateSearch: v.object({ page: searchPage }),
  component: SettlementHistoryScreen,
});

/**
 * 決済履歴。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#決済履歴
 */
function SettlementHistoryScreen() {
  const { noSettlements } = useMessages(historyMessages);
  const { settlementHistory } = useMessages(layoutMessages);
  const navigate = Route.useNavigate();
  const { page } = Route.useSearch();
  const settlements = useQuery(
    pageQuery<SettlementSummary>("session", "/me/settlements", { page }),
  );

  return (
    <>
      <HistoryHeading title={settlementHistory} />
      <PagedResult
        emptyMessage={noSettlements}
        onPageChange={(nextPage) =>
          void navigate({ search: { page: nextPage }, resetScroll: false })
        }
        query={settlements}
      >
        {(items) => (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(360px,100%),1fr))] gap-4">
            {items.map((settlement) => (
              <SettlementCard key={settlement.settlementId} settlement={settlement} />
            ))}
          </ul>
        )}
      </PagedResult>
    </>
  );
}
