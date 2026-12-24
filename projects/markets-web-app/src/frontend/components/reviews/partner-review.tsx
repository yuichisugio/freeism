import { Button } from "@heroui/react";
import { useState } from "react";
import { useController } from "react-hook-form";

import { replaceReviewRequestSchema, type Review } from "../../../shared/contracts/settlements.ts";
import { apiPath } from "../../api/api-client.ts";
import { useMessages } from "../../i18n/language.ts";
import { reviewMessages } from "../../i18n/messages/review-messages.ts";
import { useApiMutation } from "../../query/api-mutation.ts";
import { FailureNotice } from "../failure-notice.tsx";
import { FormTextField, SubmitButton, useValidatedForm } from "../form.tsx";
import { Notice } from "../notice.tsx";
import { useDisplayName, UserLink } from "../user-name.tsx";
import { StarRating, StarRatingField } from "./star-rating.tsx";

/** 評価する相手と、その相手との間の評価。 */
export interface ReviewPartner {
  userId: string;
  name: string;
  /** 評価を保存する先の落札者。落札者が出品者を評価するときは、本人とする。 */
  winnerUserId: string;
  review: Review | null;
  receivedReview: Review | null;
}

/**
 * 取引の相手1人との評価。受けた評価と、評価の入力欄を表示する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#相互評価
 */
export function PartnerReview({
  settlementId,
  partner,
  isInitiallyOpen,
}: {
  settlementId: string;
  partner: ReviewPartner;
  /** 入力欄を最初から開くか。相手が多いときは、押すまで開かない。 */
  isInitiallyOpen: boolean;
}) {
  const messages = useMessages(reviewMessages);
  const displayName = useDisplayName();
  const [isOpen, setIsOpen] = useState(isInitiallyOpen);
  const { review, receivedReview } = partner;

  return (
    <li className="grid gap-3 p-4.5">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <UserLink {...partner} />
        {!isOpen && (
          <span className="ml-auto flex items-center gap-2.5">
            {review && <StarRating rating={review.rating} />}
            <Button
              aria-label={messages.reviewOf(displayName(partner.name))}
              onPress={() => setIsOpen(true)}
              size="sm"
              variant="outline"
            >
              {messages.review}
            </Button>
          </span>
        )}
      </div>
      {receivedReview && (
        <div className="text-[13px]">
          <p>
            {messages.received} <StarRating rating={receivedReview.rating} />
          </p>
          <p className="wrap-anywhere whitespace-pre-line">{receivedReview.comment}</p>
        </div>
      )}
      {isOpen && (
        <ReviewForm isFocused={!isInitiallyOpen} partner={partner} settlementId={settlementId} />
      )}
    </li>
  );
}

// --------------------------------------------------

function ReviewForm({
  settlementId,
  partner: { name, winnerUserId, review },
  isFocused,
}: {
  settlementId: string;
  partner: ReviewPartner;
  /** 開いたときにフォーカスを移すか。開くボタンが消えるためである。 */
  isFocused: boolean;
}) {
  const messages = useMessages(reviewMessages);
  const displayName = useDisplayName();
  const form = useValidatedForm({
    schema: replaceReviewRequestSchema,
    defaultValues: { rating: review?.rating, comment: review?.comment ?? "" },
  });
  const rating = useController({ control: form.control, name: "rating" });
  const save = useApiMutation<Review, Review>((body) => ({
    method: "PUT",
    path: apiPath`/settlements/${settlementId}/winners/${winnerUserId}/review`,
    body,
  }));

  return (
    <form
      aria-label={messages.reviewOf(displayName(name))}
      className="grid gap-3"
      noValidate
      // 編集を始めたら、前の保存の結果を消す。
      onChangeCapture={() => save.isSuccess && save.reset()}
      onSubmit={form.handleSubmit((values) =>
        save.mutate(values, { onSuccess: (saved) => form.reset(saved) }),
      )}
      ref={isFocused ? focusOnce : undefined}
      tabIndex={-1}
    >
      <StarRatingField
        errorMessage={rating.fieldState.error && messages.ratingRequired}
        onChange={rating.field.onChange}
        ref={rating.field.ref}
        value={rating.field.value}
      />
      <FormTextField control={form.control} isMultiline label={messages.comment} name="comment" />
      {save.error && (
        <FailureNotice error={save.error} fieldLabels={{ comment: messages.commentField }} />
      )}
      {save.isSuccess && (
        <Notice isFocused status="success">
          {messages.saved}
        </Notice>
      )}
      <div>
        <SubmitButton isPending={save.isPending}>{messages.save}</SubmitButton>
      </div>
    </form>
  );
}

function focusOnce(element: HTMLElement | null) {
  element?.focus();
}
