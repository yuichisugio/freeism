import { Button } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";

import type { AuctionDetail } from "../../../shared/contracts/auctions.ts";
import type { AcceptedBid } from "../../../shared/contracts/bids.ts";
import type { AcceptedPurchase } from "../../../shared/contracts/buy-now.ts";
import type { PointsConnection } from "../../../shared/contracts/points-connections.ts";
import { apiPath } from "../../api/api-client.ts";
import { useLogin } from "../../auth/login-modal.tsx";
import { saveReturnPath } from "../../auth/return-path.ts";
import { useViewer } from "../../auth/viewer.tsx";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { auctionDetailMessages } from "../../i18n/messages/auction-detail-messages.ts";
import { authMessages } from "../../i18n/messages/auth-messages.ts";
import { dataQuery } from "../../query/api-query.ts";
import { ButtonLink } from "../app-link.tsx";
import { ConfirmPanel } from "../confirm-panel.tsx";
import { DateTime } from "../date-time.tsx";
import { LoadFailure } from "../failure-notice.tsx";
import { Notice } from "../notice.tsx";
import { Panel } from "../panel.tsx";
import { Loading, QueryResult } from "../query-result.tsx";
import { BidForm, BidReview } from "./bid-form.tsx";
import type { BidInput } from "./bid-input.ts";
import { BidStanding } from "./bid-standing.tsx";
import { findPayers, type Payers } from "./payer.tsx";
import {
  PurchaseForm,
  type PurchaseInput,
  PurchaseResult,
  PurchaseReview,
} from "./purchase-form.tsx";
import { toUnitPrice } from "./ranking.tsx";
import { useReview } from "./use-review.ts";

/** 直前に終えた操作。 */
type TradeResult =
  | { type: "bid"; bid: AcceptedBid }
  | { type: "limitCancelled" }
  | { type: "purchase"; purchase: AcceptedPurchase };

/**
 * 入札と即時購入の欄。できない間は、理由を示す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#入札
 */
export function TradePanel({ auction }: { auction: AuctionDetail }) {
  const { panel } = useMessages(auctionDetailMessages);
  const [result, setResult] = useState<TradeResult | null>(null);
  return (
    <section aria-label={panel.label} className="grid gap-3.5">
      {result && <ResultNotice packageTick={auction.packageTick} result={result} />}
      <TradeContent auction={auction} setResult={setResult} />
    </section>
  );
}

function ResultNotice({ result, packageTick }: { result: TradeResult; packageTick: string }) {
  const { bid } = useMessages(auctionDetailMessages);
  switch (result.type) {
    case "purchase":
      return <PurchaseResult settlementId={result.purchase.settlementId} />;
    case "limitCancelled":
      return (
        <Notice isFocused key="limitCancelled" status="success">
          {bid.limitCancelled}
        </Notice>
      );
    case "bid": {
      const { acceptedPriceTickCount, quantity } = result.bid;
      return (
        <Notice isFocused key="bid" status="success">
          <p>{bid.accepted}</p>
          <p>
            {bid.acceptedPrice(
              formatNumber(toUnitPrice(acceptedPriceTickCount, packageTick)),
              formatNumber(quantity),
            )}
          </p>
        </Notice>
      );
    }
  }
}

function TradeContent({
  auction,
  setResult,
}: {
  auction: AuctionDetail;
  setResult: (result: TradeResult | null) => void;
}) {
  const { panel } = useMessages(auctionDetailMessages);
  const { login } = useMessages(authMessages);
  const viewer = useViewer();
  const openLogin = useLogin();

  if (auction.status === "CANCELLED") return <Reason>{panel.cancelled}</Reason>;
  if (auction.status === "CLOSING") {
    return (
      <Reason
        action={
          viewer.status === "user" && (
            <ButtonLink href="/me/histories/settlements" variant="outline">
              {panel.settlementHistory}
            </ButtonLink>
          )
        }
      >
        {panel.ended}
      </Reason>
    );
  }
  if (viewer.status === "loading") return <Loading />;
  if (viewer.status === "failed") {
    return (
      <LoadFailure error={viewer.error} isReloading={viewer.isReloading} onReload={viewer.reload} />
    );
  }
  if (viewer.status === "guest") {
    return (
      <Reason action={<Button onPress={() => openLogin()}>{login}</Button>}>
        {panel.loginRequired}
      </Reason>
    );
  }
  const { userId, isClosed } = viewer.user;
  if (isClosed) return <Reason>{panel.closedAccount}</Reason>;
  if (auction.seller.userId === userId) return <Reason>{panel.ownAuction}</Reason>;
  if (auction.status === "SCHEDULED") {
    return (
      <Reason>
        {panel.notStarted[0]}
        <DateTime value={auction.startsAt} />
        {panel.notStarted[1]}
      </Reason>
    );
  }
  return (
    <>
      {auction.buyNowPending && <Reason>{panel.buyNowPending}</Reason>}
      {/* 結果を待つ間も入力を保つため、消さずに隠す。 */}
      <div hidden={auction.buyNowPending}>
        <Trade auction={auction} setResult={setResult} userId={userId} />
      </div>
    </>
  );
}

/** 入札できない理由と、次の操作。 */
function Reason({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <Panel>
      <p>{children}</p>
      {action}
    </Panel>
  );
}

interface TradeProps {
  auction: AuctionDetail;
  userId: string;
  setResult: (result: TradeResult | null) => void;
}

/** 支払いに使える連携があれば入力欄を、なければ連携への案内を表示する。 */
function Trade(props: TradeProps) {
  const { panel } = useMessages(auctionDetailMessages);
  const { auction, userId, setResult } = props;
  const connections = useQuery(dataQuery<PointsConnection[]>("session", "/me/points-connections"));
  return (
    <QueryResult query={connections}>
      {(items) => {
        const payers = findPayers(auction, items);
        if (payers.options.length > 0) return <TradeForms {...props} payers={payers} />;
        const isLinked =
          payers.isFixed || items.some(({ providerId }) => providerId === auction.providerId);
        return (
          <>
            <BidStanding
              auction={auction}
              onLimitCancelled={() => setResult({ type: "limitCancelled" })}
              userId={userId}
            />
            <Reason
              action={
                <ButtonLink
                  href="/settings/points-connection"
                  onPress={() => saveReturnPath(apiPath`/auctions/${auction.auctionId}`)}
                >
                  {isLinked ? panel.reauthorize : panel.connect}
                </ButtonLink>
              }
            >
              {isLinked ? panel.reauthorizationRequired : panel.connectionRequired}
            </Reason>
          </>
        );
      }}
    </QueryResult>
  );
}

function TradeForms({ auction, userId, payers, setResult }: TradeProps & { payers: Payers }) {
  const {
    bid: bidMessages,
    payer,
    purchase: purchaseMessages,
  } = useMessages(auctionDetailMessages);
  const { auctionId, buyNowPrice, remainingQuantity, bidders } = auction;
  /** 送り終えた回数。入力欄を、最初の状態に戻すために使う。 */
  const [completedCount, setCompletedCount] = useState(0);
  const complete = (result: TradeResult) => {
    setCompletedCount((count) => count + 1);
    setResult(result);
  };
  // 確認した内容を、そのまま送る。
  // 取り直した状態で変えると、別の要求とみなされて、二重に確定する。
  const bid = useReview<BidInput, AcceptedBid>({
    toCommand: (input) => ({
      method: "POST",
      path: apiPath`/auctions/${auctionId}/bids`,
      body: input,
      isIdempotent: true,
    }),
    onConfirmed: (accepted) => complete({ type: "bid", bid: accepted }),
  });
  const purchase = useReview<PurchaseInput, AcceptedPurchase>({
    toCommand: (input) => ({
      method: "POST",
      path: apiPath`/auctions/${auctionId}/buy-now`,
      body: input,
      isIdempotent: true,
    }),
    onConfirmed: (accepted) => complete({ type: "purchase", purchase: accepted }),
  });
  const startReview =
    <Input,>(open: (input: Input) => void) =>
    (input: Input) => {
      setResult(null);
      open(input);
    };

  return (
    <>
      <div className="grid gap-3.5" hidden={bid.input !== null || purchase.input !== null}>
        <BidStanding
          auction={auction}
          onLimitCancelled={() => complete({ type: "limitCancelled" })}
          userId={userId}
        />
        <BidForm
          auction={auction}
          key={`bid-${completedCount}`}
          onReview={startReview(bid.open)}
          payers={payers}
          userId={userId}
        />
        {buyNowPrice !== null && remainingQuantity > 0 && (
          <PurchaseForm
            auction={auction}
            buyNowPrice={buyNowPrice}
            key={`purchase-${completedCount}`}
            onReview={startReview(purchase.open)}
            payers={payers}
          />
        )}
      </div>
      {bid.input && (
        <ConfirmPanel
          confirmation={bid.confirmation}
          confirmLabel={bidMessages.confirm}
          fieldLabels={{
            priceTickCount: bidMessages.price,
            quantity: bidMessages.quantity,
            autoBidMaxTickCount: bidMessages.limit,
            pointsConnectionId: payer.label,
          }}
          title={bidMessages.reviewTitle}
        >
          <BidReview auction={auction} input={bid.input} payers={payers} />
        </ConfirmPanel>
      )}
      {purchase.input && buyNowPrice !== null && (
        <ConfirmPanel
          confirmation={purchase.confirmation}
          confirmLabel={purchaseMessages.confirm}
          fieldLabels={{ quantity: bidMessages.quantity, pointsConnectionId: payer.label }}
          title={purchaseMessages.reviewTitle}
        >
          <PurchaseReview
            auction={auction}
            buyNowPrice={buyNowPrice}
            input={purchase.input}
            isBidder={bidders.some((bidder) => bidder.userId === userId)}
            payers={payers}
          />
        </ConfirmPanel>
      )}
    </>
  );
}
