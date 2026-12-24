import { Button } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type UseFormReturn, useWatch } from "react-hook-form";

import type { AuctionVersion } from "../../../../shared/contracts/auction-inputs.ts";
import type { AuctionDetail } from "../../../../shared/contracts/auctions.ts";
import type { PointsConnection } from "../../../../shared/contracts/points-connections.ts";
import { ApiError, apiPath } from "../../../api/api-client.ts";
import { useViewerUser } from "../../../auth/viewer.tsx";
import { BackLink } from "../../../components/back-link.tsx";
import { ConfirmPanel } from "../../../components/confirm-panel.tsx";
import { FailureNotice } from "../../../components/failure-notice.tsx";
import { SubmitButton, useValidatedForm } from "../../../components/form.tsx";
import { CriterionBar, CriterionRatio } from "../../../components/identity-mark.tsx";
import { AuctionFields } from "../../../components/listing/auction-fields.tsx";
import { useListingFieldLabels } from "../../../components/listing/listing-failure.ts";
import {
  clearPoints,
  createListingSchema,
  type ListingFormValues,
  pickChanges,
  toInputValues,
  type ValidAuction,
} from "../../../components/listing/listing-form.ts";
import {
  AuctionReview,
  ChosenPoints,
  StartWarning,
  toReviewedAuction,
  usePointsSummary,
} from "../../../components/listing/listing-review.tsx";
import { PointsPicker } from "../../../components/listing/points-picker.tsx";
import {
  ConnectionName,
  ConnectionSelect,
  PointsLinkGuide,
  SellingConnections,
} from "../../../components/listing/selling-connections.tsx";
import { useListingConfirmation } from "../../../components/listing/use-listing-confirmation.ts";
import { PageHeading, Panel } from "../../../components/panel.tsx";
import { EmptyMessage, QueryResult } from "../../../components/query-result.tsx";
import { formatNumber } from "../../../i18n/format.ts";
import { useMessages } from "../../../i18n/language.ts";
import { errorMessages } from "../../../i18n/messages/error-messages.ts";
import { listingMessages } from "../../../i18n/messages/listing-messages.ts";
import { dataQuery } from "../../../query/api-query.ts";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** 出品の編集を保存した直後に、詳細の画面で案内するか。 */
    isAuctionUpdated?: boolean;
  }
}

export const Route = createFileRoute("/auctions/$auctionId/edit")({
  staticData: { access: "user", navigationPath: "/me/histories/created" },
  component: EditAuctionScreen,
});

/**
 * 開始前のオークションの編集。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#設定項目の更新
 */
function EditAuctionScreen() {
  const messages = useMessages(listingMessages);
  const errors = useMessages(errorMessages).api;
  const { userId } = useViewerUser();
  const { auctionId } = Route.useParams();
  const auction = useQuery(dataQuery<AuctionDetail>("public", apiPath`/auctions/${auctionId}`));
  // 最新の内容を読み込んだら、入力欄を作り直す。
  const [reloadCount, setReloadCount] = useState(0);
  const loadLatest = async () => {
    await auction.refetch();
    setReloadCount((count) => count + 1);
  };

  return (
    <div className="mx-auto max-w-190">
      <BackLink href={apiPath`/auctions/${auctionId}`}>{messages.backToAuction}</BackLink>
      <PageHeading>{messages.editTitle}</PageHeading>
      <QueryResult query={auction}>
        {(data) => {
          const refusal = findRefusal(data, userId);
          return refusal ? (
            <EmptyMessage>{errors[refusal]}</EmptyMessage>
          ) : (
            <EditAuctionForm
              auction={data}
              key={reloadCount}
              loadLatestButton={
                <Button
                  className="justify-self-start"
                  isPending={auction.isFetching}
                  onPress={() => void loadLatest()}
                  variant="outline"
                >
                  {messages.loadLatest}
                </Button>
              }
            />
          );
        }}
      </QueryResult>
    </div>
  );
}

/** 編集できない理由を、APIが編集を断るときと同じコードで返す。 */
function findRefusal({ seller, status, startsAt }: AuctionDetail, userId: string) {
  if (seller.userId !== userId) return "PERMISSION_DENIED";
  if (status === "CANCELLED") return "AUCTION_CANCELLED";
  if (status !== "SCHEDULED" || Date.parse(startsAt) <= Date.now()) {
    return "AUCTION_ALREADY_STARTED";
  }
  return null;
}

// --------------------------------------------------

function EditAuctionForm({
  auction,
  loadLatestButton,
}: {
  auction: AuctionDetail;
  loadLatestButton: ReactNode;
}) {
  const messages = useMessages(listingMessages);
  const labelFields = useListingFieldLabels();
  const summarizePoints = usePointsSummary();
  const navigate = Route.useNavigate();
  // 編集の間に取得し直しても、開いたときの内容からの変更を送る。
  const [saved] = useState(auction);
  const [savedValues] = useState(() => toInputValues(auction));
  const [keepsPoints, setKeepsPoints] = useState(true);
  const pointsRef = useRef<HTMLDivElement>(null);
  const form = useValidatedForm({
    schema: createListingSchema(keepsPoints ? saved.packageTick : null),
    defaultValues: { pointsConnectionId: "", auctions: [savedValues] },
  });
  const { control } = form;
  const confirmation = useListingConfirmation<
    { auctions: ValidAuction[]; values: ListingFormValues },
    AuctionVersion
  >({
    toCommand: ({ auctions: [valid], values }) => {
      const { pointsConnectionId, pointPackages, evaluationCriteria } = valid!;
      return {
        method: "PATCH",
        path: apiPath`/auctions/${saved.auctionId}`,
        body: {
          expectedVersion: saved.version,
          ...pickChanges(valid!, values.auctions[0]!, savedValues),
          ...(!keepsPoints && { pointsConnectionId, pointPackages, evaluationCriteria }),
        },
      };
    },
    onConfirmed: () =>
      void navigate({
        to: "/auctions/$auctionId",
        params: { auctionId: saved.auctionId },
        state: { isAuctionUpdated: true },
        ignoreBlocker: true,
      }),
  });
  const { input, review, error } = confirmation;
  const fieldLabels = labelFields(error, input?.auctions);
  const failureAction =
    error instanceof ApiError && error.code === "VERSION_CONFLICT" ? (
      loadLatestButton
    ) : (
      <PointsLinkGuide error={error} />
    );
  const [valid] = input?.auctions ?? [];

  /** 保存済みの内容と指定し直しを切り替える。押したボタンがなくなるため、欄へフォーカスを移す。 */
  const switchPoints = (keeps: boolean) => {
    setKeepsPoints(keeps);
    if (keeps) clearPoints(form.setValue, 0);
    pointsRef.current?.focus();
  };

  return (
    <>
      <form
        className="grid grid-cols-1 gap-4"
        hidden={review !== null}
        noValidate
        onSubmit={form.handleSubmit((output) =>
          confirmation.open({ ...output, values: form.getValues() }),
        )}
      >
        <Panel>
          <AuctionFields
            control={control}
            index={0}
            savedPackageTick={keepsPoints ? saved.packageTick : null}
          >
            <div ref={pointsRef} tabIndex={-1}>
              {keepsPoints ? (
                <SavedPoints auction={saved} onReselect={() => switchPoints(false)} />
              ) : (
                <div className="grid grid-cols-1 gap-3">
                  <SellingConnections>
                    {(connections) => (
                      <PointsReselection
                        connections={connections}
                        form={form}
                        savedProviderId={saved.providerId}
                      />
                    )}
                  </SellingConnections>
                  <Button
                    className="justify-self-start"
                    onPress={() => switchPoints(true)}
                    size="sm"
                    variant="ghost"
                  >
                    {messages.points.keep}
                  </Button>
                </div>
              )}
            </div>
          </AuctionFields>
        </Panel>
        {!review && error && (
          <>
            <FailureNotice error={error} fieldLabels={fieldLabels} />
            {failureAction}
          </>
        )}
        <div className="flex justify-end">
          <SubmitButton isPending={false}>{messages.confirm}</SubmitButton>
        </div>
      </form>
      {review && input && valid && (
        <ConfirmPanel
          confirmLabel={messages.save}
          confirmation={confirmation}
          failureAction={failureAction}
          fieldLabels={fieldLabels}
        >
          <div className="grid grid-cols-1 gap-4">
            <AuctionReview
              auction={toReviewedAuction(valid)}
              points={
                keepsPoints
                  ? summarizePoints(saved)
                  : [
                      {
                        term: messages.points.title,
                        detail: <ChosenPoints auction={valid} values={input.values.auctions[0]!} />,
                      },
                      {
                        term: messages.fields.pointsConnectionId,
                        detail: <ConnectionName pointsConnectionId={valid.pointsConnectionId} />,
                      },
                    ]
              }
            />
            <StartWarning />
          </div>
        </ConfirmPanel>
      )}
    </>
  );
}

/** 指定し直すまで表示する、保存済みの割合と入札の単位。 */
function SavedPoints({
  auction: { packageNames, components, packageTick },
  onReselect,
}: {
  auction: AuctionDetail;
  onReselect: () => void;
}) {
  const { points, bidUnitOf } = useMessages(listingMessages);
  return (
    <fieldset className="grid min-w-0 grid-cols-1 gap-2">
      <legend className="mb-2 font-medium">{points.title}</legend>
      {packageNames.length > 0 && (
        <p className="wrap-anywhere">
          {packageNames.map((name) => (
            <bdi className="mr-2" key={name}>
              {name}
            </bdi>
          ))}
        </p>
      )}
      <CriterionBar criteria={components} />
      <CriterionRatio criteria={components} />
      <p className="text-muted text-[13px]">{bidUnitOf(formatNumber(packageTick))}</p>
      <Button className="justify-self-start" onPress={onReselect} size="sm" variant="outline">
        {points.reselect}
      </Button>
    </fieldset>
  );
}

/** 名義と、パッケージ・評価軸の指定し直し。最初の名義は、今と同じ接続先のものを優先する。 */
function PointsReselection({
  form: { control, resetField, setValue },
  connections,
  savedProviderId,
}: {
  form: UseFormReturn<ListingFormValues, unknown, unknown>;
  connections: [PointsConnection, ...PointsConnection[]];
  savedProviderId: string;
}) {
  const pointsConnectionId = useWatch({ control, name: "pointsConnectionId" });
  const { pointsConnectionId: initialId } =
    connections.find(({ providerId }) => providerId === savedProviderId) ?? connections[0];
  useEffect(() => {
    resetField("pointsConnectionId", { defaultValue: initialId });
  }, [resetField, initialId]);

  return (
    <>
      <ConnectionSelect
        connections={connections}
        control={control}
        onChange={() => clearPoints(setValue, 0)}
      />
      <PointsPicker control={control} index={0} pointsConnectionId={pointsConnectionId} />
    </>
  );
}
