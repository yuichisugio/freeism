import { Button } from "@heroui/react";
import { createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { type ReactNode, useId, useRef } from "react";
import { useFieldArray, useWatch } from "react-hook-form";

import type { AuctionVersion } from "../../../shared/contracts/auction-inputs.ts";
import type { PointsConnection } from "../../../shared/contracts/points-connections.ts";
import { ConfirmPanel } from "../../components/confirm-panel.tsx";
import { FailureNotice } from "../../components/failure-notice.tsx";
import { SubmitButton, useValidatedForm } from "../../components/form.tsx";
import { AuctionFields } from "../../components/listing/auction-fields.tsx";
import { useListingFieldLabels } from "../../components/listing/listing-failure.ts";
import {
  clearPoints,
  createListingSchema,
  EMPTY_AUCTION,
  type ListingFormValues,
  type ValidAuction,
} from "../../components/listing/listing-form.ts";
import { ListingHeading } from "../../components/listing/listing-heading.tsx";
import {
  AuctionReview,
  ChosenPoints,
  StartWarning,
  toReviewedAuction,
} from "../../components/listing/listing-review.tsx";
import { PointsPicker } from "../../components/listing/points-picker.tsx";
import {
  ConnectionName,
  ConnectionSelect,
  PointsLinkGuide,
  SellingConnections,
} from "../../components/listing/selling-connections.tsx";
import { useListingConfirmation } from "../../components/listing/use-listing-confirmation.ts";
import { Panel } from "../../components/panel.tsx";
import { useMessages } from "../../i18n/language.ts";
import { listingMessages } from "../../i18n/messages/listing-messages.ts";

export const Route = createFileRoute("/auctions/new")({
  staticData: { access: "user" },
  component: CreateAuctionsScreen,
});

/**
 * 出品フォーム。1件以上の出品を、まとめて作成する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#出品api
 */
function CreateAuctionsScreen() {
  return (
    <div className="mx-auto max-w-190">
      <ListingHeading />
      <SellingConnections>
        {(connections) => <CreateAuctionsForm connections={connections} />}
      </SellingConnections>
    </div>
  );
}

const LISTING_SCHEMA = createListingSchema();

function CreateAuctionsForm({
  connections,
}: {
  connections: [PointsConnection, ...PointsConnection[]];
}) {
  const messages = useMessages(listingMessages);
  const labelFields = useListingFieldLabels();
  const navigate = Route.useNavigate();
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const form = useValidatedForm({
    schema: LISTING_SCHEMA,
    defaultValues: {
      pointsConnectionId: connections[0].pointsConnectionId,
      auctions: [EMPTY_AUCTION],
    },
  });
  const { control } = form;
  const auctions = useFieldArray({ control, name: "auctions" });
  const pointsConnectionId = useWatch({ control, name: "pointsConnectionId" });
  const confirmation = useListingConfirmation<
    { auctions: ValidAuction[]; values: ListingFormValues },
    AuctionVersion[]
  >({
    toCommand: (input) => ({
      method: "POST",
      path: "/auctions",
      body: { auctions: input.auctions },
      isIdempotent: true,
    }),
    onConfirmed: (_, input) =>
      void navigate({
        to: "/me/histories/created",
        state: { createdAuctionCount: input.auctions.length },
        ignoreBlocker: true,
      }),
  });
  const { input, review, error } = confirmation;
  const fieldLabels = labelFields(error, input?.auctions);

  return (
    <>
      <form
        className="grid grid-cols-1 gap-4"
        hidden={review !== null}
        noValidate
        onSubmit={form.handleSubmit((valid) =>
          confirmation.open({ ...valid, values: form.getValues() }),
        )}
      >
        <ConnectionSelect
          connections={connections}
          control={control}
          onChange={() => {
            for (const index of auctions.fields.keys()) clearPoints(form.setValue, index);
          }}
        />
        {auctions.fields.map(({ id }, index) => (
          <AuctionPanel
            index={index}
            key={id}
            onRemove={
              auctions.fields.length > 1
                ? () => {
                    auctions.remove(index);
                    // 押したボタンがなくなるため、次に使うボタンへフォーカスを移す。
                    addButtonRef.current?.focus();
                  }
                : undefined
            }
          >
            <AuctionFields control={control} index={index}>
              <PointsPicker
                control={control}
                index={index}
                pointsConnectionId={pointsConnectionId}
              />
            </AuctionFields>
          </AuctionPanel>
        ))}
        {!review && error && (
          <>
            <FailureNotice error={error} fieldLabels={fieldLabels} />
            <PointsLinkGuide error={error} />
          </>
        )}
        <div className="flex flex-wrap justify-between gap-2">
          <Button
            onPress={() => auctions.append(EMPTY_AUCTION)}
            ref={addButtonRef}
            variant="outline"
          >
            <Plus aria-hidden="true" />
            {messages.addAuction}
          </Button>
          <SubmitButton isPending={false}>{messages.confirm}</SubmitButton>
        </div>
      </form>
      {review && input && (
        <ConfirmPanel
          confirmLabel={messages.create}
          confirmation={confirmation}
          failureAction={<PointsLinkGuide error={error} />}
          fieldLabels={fieldLabels}
        >
          <div className="grid grid-cols-1 gap-6">
            {input.auctions.map((auction, index) => (
              <section className="grid grid-cols-1 gap-2" key={index}>
                {input.auctions.length > 1 && <h3>{messages.auctionNumber(index + 1)}</h3>}
                <AuctionReview
                  auction={toReviewedAuction(auction)}
                  points={[
                    {
                      term: messages.points.title,
                      detail: (
                        <ChosenPoints auction={auction} values={input.values.auctions[index]!} />
                      ),
                    },
                    {
                      term: messages.fields.pointsConnectionId,
                      detail: <ConnectionName pointsConnectionId={auction.pointsConnectionId} />,
                    },
                  ]}
                />
              </section>
            ))}
            <StartWarning />
          </div>
        </ConfirmPanel>
      )}
    </>
  );
}

/** 出品1件の枠。2件以上あるときだけ、番号の見出しと外すボタンを置く。 */
function AuctionPanel({
  index,
  onRemove,
  children,
}: {
  index: number;
  /** 出品が1件だけなら省く。 */
  onRemove?: () => void;
  children: ReactNode;
}) {
  const messages = useMessages(listingMessages);
  const titleId = useId();
  return (
    <section aria-labelledby={onRemove && titleId}>
      <Panel>
        {onRemove && (
          <div className="flex items-center justify-between gap-2">
            <h2 id={titleId}>{messages.auctionNumber(index + 1)}</h2>
            <Button
              aria-label={messages.removeAuctionNumber(index + 1)}
              onPress={onRemove}
              size="sm"
              variant="danger-soft"
            >
              {messages.removeAuction}
            </Button>
          </div>
        )}
        {children}
      </Panel>
    </section>
  );
}
