import { Button } from "@heroui/react";
import { useState } from "react";

import type { AuctionDetail } from "../../../shared/contracts/auctions.ts";
import { apiPath } from "../../api/api-client.ts";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { auctionDetailMessages } from "../../i18n/messages/auction-detail-messages.ts";
import { useApiMutation } from "../../query/api-mutation.ts";
import { Amount } from "../amount.tsx";
import { ConfirmDialog } from "../confirm-dialog.tsx";
import { FailureNotice } from "../failure-notice.tsx";
import { SummaryList } from "../panel.tsx";
import { findStanding } from "./bid-input.ts";
import { toUnitPrice } from "./ranking.tsx";

/**
 * 入札中の本人の、現在の入札・割当・自動入札の上限。入札していなければ、何も表示しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#入札
 */
export function BidStanding({
  auction,
  userId,
  onLimitCancelled,
}: {
  auction: AuctionDetail;
  userId: string;
  onLimitCancelled: () => void;
}) {
  const { bid, quantityOf } = useMessages(auctionDetailMessages);
  const { auctionId, packageTick } = auction;
  const { allocation, limitTickCount } = findStanding(auction, userId);
  if (!allocation) return null;
  return (
    <SummaryList
      items={[
        {
          term: bid.currentBid,
          detail: (
            <>
              <Amount value={toUnitPrice(allocation.bid.priceTickCount, packageTick)} /> ×{" "}
              {quantityOf(formatNumber(allocation.bid.quantity))}
            </>
          ),
        },
        { term: bid.allocated, detail: quantityOf(formatNumber(allocation.allocatedQuantity)) },
        {
          term: bid.limit,
          detail:
            limitTickCount === null ? (
              bid.noLimit
            ) : (
              <span className="-my-2 inline-flex flex-wrap items-center justify-end gap-x-2">
                <Amount value={toUnitPrice(limitTickCount, packageTick)} />
                <LimitCancellation auctionId={auctionId} onCancelled={onLimitCancelled} />
              </span>
            ),
        },
      ]}
    />
  );
}

/** 自動入札の取消。受け付け済みの入札は残る。 */
function LimitCancellation({
  auctionId,
  onCancelled,
}: {
  auctionId: string;
  onCancelled: () => void;
}) {
  const { bid } = useMessages(auctionDetailMessages);
  const [isConfirming, setIsConfirming] = useState(false);
  const cancel = useApiMutation(() => ({
    method: "DELETE",
    path: apiPath`/auctions/${auctionId}/auto-bid`,
  }));
  return (
    <>
      <Button
        className="text-danger"
        onPress={() => {
          cancel.reset();
          setIsConfirming(true);
        }}
        size="sm"
        variant="ghost"
      >
        {bid.cancelLimit}
      </Button>
      <ConfirmDialog
        confirmLabel={bid.cancelLimit}
        isOpen={isConfirming}
        isPending={cancel.isPending}
        onCancel={() => setIsConfirming(false)}
        onConfirm={() =>
          cancel.mutate(undefined, {
            onSuccess: () => {
              setIsConfirming(false);
              onCancelled();
            },
          })
        }
        title={bid.cancelLimitTitle}
      >
        <p>{bid.cancelLimitDescription}</p>
        {cancel.error && <FailureNotice error={cancel.error} />}
      </ConfirmDialog>
    </>
  );
}
