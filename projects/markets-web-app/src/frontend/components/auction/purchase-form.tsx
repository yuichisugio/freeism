import { Button } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import * as v from "valibot";

import type { AuctionDetail } from "../../../shared/contracts/auctions.ts";
import type { Settlement } from "../../../shared/contracts/settlements.ts";
import { normalizeAmount } from "../../../shared/utils/amount.ts";
import { toPriceTickCount } from "../../../shared/utils/price.ts";
import { apiPath } from "../../api/api-client.ts";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { auctionDetailMessages } from "../../i18n/messages/auction-detail-messages.ts";
import { dataQuery } from "../../query/api-query.ts";
import { auctionQuery } from "../../query/auction.ts";
import { Amount } from "../amount.tsx";
import { ButtonLink } from "../app-link.tsx";
import { FormSelect, useValidatedForm } from "../form.tsx";
import { Notice } from "../notice.tsx";
import { Panel, SummaryList } from "../panel.tsx";
import { initialPayerId, PayerName, type Payers, usePayerField } from "./payer.tsx";
import { RequiredPoints } from "./required-points.tsx";
import { StepField } from "./step-field.tsx";

/** 精算の結果を確かめ直す間隔。 */
const SETTLEMENT_POLLING_MILLISECONDS = 5_000;

export type PurchaseInput = v.InferOutput<ReturnType<typeof purchaseSchema>>;

function purchaseSchema({ remainingQuantity }: AuctionDetail) {
  return v.object({
    quantity: v.pipe(
      v.string(),
      v.digits(),
      v.transform(Number),
      v.minValue(1),
      v.maxValue(remainingQuantity),
    ),
    pointsConnectionId: v.pipe(v.string(), v.nonEmpty()),
  });
}

/** 即決価格での購入の入力。 */
export function PurchaseForm({
  auction,
  buyNowPrice,
  payers,
  onReview,
}: {
  auction: AuctionDetail;
  buyNowPrice: string;
  payers: Payers;
  onReview: (input: PurchaseInput) => void;
}) {
  const { bid, purchase } = useMessages(auctionDetailMessages);
  const payerField = usePayerField(payers);
  const payerId = initialPayerId(payers);
  const form = useValidatedForm({
    schema: purchaseSchema(auction),
    defaultValues: { quantity: "1", pointsConnectionId: payerId },
  });
  const { reset, control } = form;
  // 入札で名義が固定されたら、まだ選んでいない名義を合わせる。
  useEffect(() => {
    reset({ quantity: "1", pointsConnectionId: payerId }, { keepDirtyValues: true });
  }, [reset, payerId]);
  // 名義が固定されたら、先に選んでいた名義ではなく、固定された名義を使う。
  const openReview = (input: PurchaseInput) =>
    onReview(payers.isFixed ? { ...input, pointsConnectionId: payerId } : input);

  return (
    <Panel>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2>{purchase.title}</h2>
        <Amount size="md" value={buyNowPrice} />
      </div>
      <form className="grid gap-4" noValidate onSubmit={form.handleSubmit(openReview)}>
        <StepField
          control={control}
          description={bid.quantityDescription("1", formatNumber(auction.remainingQuantity))}
          label={bid.quantity}
          maximum={String(auction.remainingQuantity)}
          minimum="1"
          name="quantity"
          step="1"
        />
        {!payers.isFixed && (
          <FormSelect control={control} name="pointsConnectionId" {...payerField} />
        )}
        <Button type="submit" variant="outline">
          {purchase.open}
        </Button>
      </form>
    </Panel>
  );
}

/** 即時購入の確認の内容。 */
export function PurchaseReview({
  auction,
  buyNowPrice,
  input: { quantity, pointsConnectionId },
  payers,
  isBidder,
}: {
  auction: AuctionDetail;
  buyNowPrice: string;
  input: PurchaseInput;
  payers: Payers;
  isBidder: boolean;
}) {
  const { bid, payer, purchase, quantityOf } = useMessages(auctionDetailMessages);
  const priceTickCount = toPriceTickCount(buyNowPrice, auction.packageTick)!;
  return (
    <div className="grid gap-4">
      <SummaryList
        items={[
          { term: purchase.unitPrice, detail: <Amount value={buyNowPrice} /> },
          { term: bid.quantity, detail: quantityOf(formatNumber(quantity)) },
          {
            term: purchase.tickCount,
            detail: <Amount value={normalizeAmount(priceTickCount.times(quantity))} />,
          },
          { term: payer.label, detail: <PayerName id={pointsConnectionId} payers={payers} /> },
        ]}
      />
      <div className="grid gap-2">
        <h3 className="font-semibold">{purchase.payment}</h3>
        <RequiredPoints
          auction={auction}
          payment={{ priceTickCount, quantity }}
          pointsConnectionId={pointsConnectionId}
        />
        <p className="text-muted text-[13px]">{bid.otherBids}</p>
      </div>
      {isBidder && <Notice status="warning">{purchase.bidRemains}</Notice>}
      <p className="text-muted text-[13px]">{purchase.allOrNothing}</p>
    </div>
  );
}

/**
 * 受け付けた購入の案内。精算の結果が出るまで、状態を取得し続ける。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#即時購入
 */
export function PurchaseResult({ settlementId }: { settlementId: string }) {
  const { purchase } = useMessages(auctionDetailMessages);
  const settlement = useQuery({
    ...dataQuery<Settlement>("session", apiPath`/settlements/${settlementId}`),
    refetchInterval: ({ state }) =>
      !state.data || state.data.data.status === "DEBITING"
        ? SETTLEMENT_POLLING_MILLISECONDS
        : false,
  });
  const status = settlement.data?.status ?? "DEBITING";
  const queryClient = useQueryClient();
  // 受け付けた時点では引き落としが終わっていないため、結果が出てから残高を取り直す。
  useEffect(() => {
    if (status === "DEBITING") return;
    void queryClient.invalidateQueries({
      predicate: ({ queryKey }) => String(queryKey[2]).endsWith("/balances"),
    });
  }, [queryClient, status]);
  // 不成立では支払名義の固定が外れるが、リアルタイム配信は本人だけの項目を知らせない。
  const restoredAuctionId = status === "FAILED_RESTORED" ? settlement.data?.auctionId : undefined;
  useEffect(() => {
    if (!restoredAuctionId) return;
    void queryClient.invalidateQueries({ queryKey: auctionQuery(restoredAuctionId).queryKey });
  }, [queryClient, restoredAuctionId]);
  const noticeStatus =
    status === "SETTLEMENT_FAILED" || status === "FAILED_RESTORED" ? "danger" : "success";
  return (
    <Notice isAlert={false} isFocused status={noticeStatus}>
      <p>{purchase.results[status]}</p>
      <ButtonLink
        className="mt-1 justify-self-start"
        href={apiPath`/settlements/${settlementId}`}
        size="sm"
        variant="outline"
      >
        {purchase.openSettlement}
      </ButtonLink>
    </Notice>
  );
}
