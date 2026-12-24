import { useQuery } from "@tanstack/react-query";

import type { AuctionDetail } from "../../../shared/contracts/auctions.ts";
import { ApiError, apiPath } from "../../api/api-client.ts";
import { dataQuery } from "../../query/api-query.ts";
import { AppLink } from "../app-link.tsx";
import { AuctionStatusChip } from "../auction-card.tsx";
import { FailureNotice } from "../failure-notice.tsx";

/** 退会や連携の解除の失敗。進行中の取引が理由なら、該当するオークションを並べる。 */
export function BlockedFailure({ error, note }: { error: Error; note?: string }) {
  const auctionIds = (error instanceof ApiError && error.problem?.auctionIds) || [];
  return (
    <div className="grid gap-3">
      <FailureNotice error={error} />
      {auctionIds.length > 0 && (
        <>
          {note && <p>{note}</p>}
          <ul className="bg-surface-secondary divide-separator divide-y rounded-3xl">
            {auctionIds.map((auctionId) => (
              <BlockingAuction auctionId={auctionId} key={auctionId} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function BlockingAuction({ auctionId }: { auctionId: string }) {
  const path = apiPath`/auctions/${auctionId}`;
  const { data: auction } = useQuery(dataQuery<AuctionDetail>("session", path));
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <AppLink className="mr-auto min-w-0 font-semibold wrap-anywhere" href={path}>
        {/* タイトルを取得するまでと、取得できないときは、IDで示す。 */}
        {auction?.title ?? <code>{auctionId}</code>}
      </AppLink>
      {auction && <AuctionStatusChip status={auction.status} />}
    </li>
  );
}
