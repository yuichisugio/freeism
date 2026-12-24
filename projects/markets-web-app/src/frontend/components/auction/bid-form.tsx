import { Button } from "@heroui/react";
import { useEffect, useState } from "react";
import * as v from "valibot";

import type { AuctionDetail } from "../../../shared/contracts/auctions.ts";
import { normalizeAmount } from "../../../shared/utils/amount.ts";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { auctionDetailMessages } from "../../i18n/messages/auction-detail-messages.ts";
import { Amount } from "../amount.tsx";
import { FormSelect, FormTextField, useValidatedForm } from "../form.tsx";
import { Notice } from "../notice.tsx";
import { Panel, SummaryList } from "../panel.tsx";
import { type BidInput, bidSchema, calculateMaximumPayment, findStanding } from "./bid-input.ts";
import { initialPayerId, PayerName, type Payers, usePayerField } from "./payer.tsx";
import { toUnitPrice } from "./ranking.tsx";
import { RequiredPoints } from "./required-points.tsx";
import { StepField } from "./step-field.tsx";

/** 入札と、自動入札の上限の入力。 */
export function BidForm({
  auction,
  userId,
  payers,
  onReview,
}: {
  auction: AuctionDetail;
  userId: string;
  payers: Payers;
  onReview: (input: BidInput) => void;
}) {
  const { bid, payer } = useMessages(auctionDetailMessages);
  const payerField = usePayerField(payers);
  const { packageTick } = auction;
  const { allocation, minimumTickCount, limitTickCount } = findStanding(auction, userId);
  const minimumPrice = toUnitPrice(normalizeAmount(minimumTickCount), packageTick);
  const minimumQuantity = String(allocation?.bid.quantity ?? 1);
  // 受理できる額を下回った上限は、そのまま送れないため、初期値にしない。
  const usableLimit =
    limitTickCount !== null && minimumTickCount.lte(limitTickCount)
      ? toUnitPrice(limitTickCount, packageTick)
      : "";
  // 自動入札が続いていれば、額を上げずに上限か数量だけを変えられるように、入札額を空にしておく。
  const price = usableLimit ? "" : minimumPrice;
  const payerId = initialPayerId(payers);

  const schema = bidSchema(auction, userId);
  const form = useValidatedForm({
    schema,
    defaultValues: {
      priceTickCount: price,
      quantity: minimumQuantity,
      autoBidMaxTickCount: usableLimit,
      pointsConnectionId: payerId,
    },
  });
  const { reset, control, formState } = form;
  const [isReviewed, setIsReviewed] = useState(false);
  // ほかの人の入札などで初期値が変わったら、まだ変えていない入力だけを合わせる。
  // 一度確認した内容は、応答が失われても同じ内容で送り直せるように、変えない。
  useEffect(() => {
    if (isReviewed) return;
    reset(
      {
        priceTickCount: price,
        quantity: minimumQuantity,
        autoBidMaxTickCount: usableLimit,
        pointsConnectionId: payerId,
      },
      { keepDirtyValues: true, keepErrors: true, keepIsSubmitted: true },
    );
  }, [reset, isReviewed, price, minimumQuantity, usableLimit, payerId]);

  const values = form.watch();
  // 名義が固定されたら、先に選んでいた名義ではなく、固定された名義を使う。
  const pointsConnectionId = payers.isFixed ? payerId : values.pointsConnectionId;
  const openReview = (input: BidInput) => {
    setIsReviewed(true);
    onReview({ ...input, pointsConnectionId });
  };
  const parsed = v.safeParse(schema, values);
  const isLimitTooLow =
    limitTickCount !== null && formState.errors.autoBidMaxTickCount?.message === "OUT_OF_RANGE";

  return (
    <Panel>
      <h2>{allocation ? bid.raiseTitle : bid.title}</h2>
      <form className="grid gap-4" noValidate onSubmit={form.handleSubmit(openReview)}>
        <StepField
          control={control}
          description={
            <>
              {bid.priceDescription(formatNumber(packageTick), formatNumber(minimumPrice))}
              <br />
              {bid.priceOptional}
            </>
          }
          label={bid.price}
          minimum={minimumPrice}
          name="priceTickCount"
          step={packageTick}
        />
        <StepField
          control={control}
          description={bid.quantityDescription(
            formatNumber(minimumQuantity),
            formatNumber(auction.quantity),
          )}
          label={bid.quantity}
          maximum={String(auction.quantity)}
          minimum={minimumQuantity}
          name="quantity"
          step="1"
        />
        <FormTextField
          autoComplete="off"
          control={control}
          description={bid.limitDescription}
          inputMode="decimal"
          label={bid.limitLabel}
          name="autoBidMaxTickCount"
        />
        {isLimitTooLow && (
          <Notice isAlert status="warning">
            {bid.limitTooLow}
          </Notice>
        )}
        {payers.isFixed ? (
          <p className="text-[13px] wrap-anywhere">
            <span className="text-muted">{payer.label}</span>{" "}
            <PayerName id={payerId} payers={payers} />
          </p>
        ) : (
          <FormSelect control={control} name="pointsConnectionId" {...payerField} />
        )}
        {pointsConnectionId && (
          <RequiredPoints
            auction={auction}
            payment={parsed.success ? calculateMaximumPayment(auction, parsed.output) : null}
            pointsConnectionId={pointsConnectionId}
          />
        )}
        <Button type="submit">{bid.review}</Button>
      </form>
    </Panel>
  );
}

/** 入札の確認の内容。 */
export function BidReview({
  auction,
  input,
  payers,
}: {
  auction: AuctionDetail;
  input: BidInput;
  payers: Payers;
}) {
  const { bid, payer, quantityOf } = useMessages(auctionDetailMessages);
  const { packageTick, viewer } = auction;
  const { priceTickCount, autoBidMaxTickCount, quantity, pointsConnectionId } = input;
  const unsetLimit = viewer?.autoBidMaxTickCount ? bid.limitUnchanged : bid.limitUnset;
  return (
    <div className="grid gap-4">
      <SummaryList
        items={[
          {
            term: bid.unitPrice,
            detail: priceTickCount ? (
              <Amount value={toUnitPrice(priceTickCount, packageTick)} />
            ) : (
              bid.automatic
            ),
          },
          { term: bid.quantity, detail: quantityOf(formatNumber(quantity)) },
          {
            term: bid.limit,
            detail: autoBidMaxTickCount ? (
              <Amount value={toUnitPrice(autoBidMaxTickCount, packageTick)} />
            ) : (
              unsetLimit
            ),
          },
          { term: payer.label, detail: <PayerName id={pointsConnectionId} payers={payers} /> },
        ]}
      />
      <div className="grid gap-2">
        <h3 className="font-semibold">{bid.maximumPayment}</h3>
        <RequiredPoints
          auction={auction}
          payment={calculateMaximumPayment(auction, input)}
          pointsConnectionId={pointsConnectionId}
        />
        <p className="text-muted text-[13px]">{bid.otherBids}</p>
      </div>
      <Notice status="warning">
        <p>{bid.irreversible}</p>
        <p>{bid.shortageRisk}</p>
      </Notice>
    </div>
  );
}
