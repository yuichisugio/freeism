import { cn, FieldError, Label, Radio, RadioGroup } from "@heroui/react";
import { Star } from "lucide-react";

import { useMessages } from "../../i18n/language.ts";
import { reviewMessages } from "../../i18n/messages/review-messages.ts";

const RATINGS = [1, 2, 3, 4, 5];

/** 評価の星。平均を示すときは、四捨五入した数の星を塗る。 */
export function StarRating({ rating }: { rating: number }) {
  const { stars } = useMessages(reviewMessages);
  return (
    <span className="inline-flex gap-0.5 align-middle">
      <span className="sr-only">{stars(rating)}</span>
      {RATINGS.map((value) => (
        <RatingStar className="size-4" isFilled={value <= rating} key={value} />
      ))}
    </span>
  );
}

/** 星を1つから5つまで選ぶ入力欄。 */
export function StarRatingField({
  value,
  onChange,
  errorMessage,
  ref,
}: {
  value: number | undefined;
  onChange: (rating: number) => void;
  errorMessage: string | undefined;
  /** 検証の失敗で、フォーカスを移す入力欄を受け取る。 */
  ref: (input: HTMLInputElement | null) => void;
}) {
  const messages = useMessages(reviewMessages);
  return (
    <RadioGroup
      className="flex-col gap-1"
      isInvalid={errorMessage !== undefined}
      isRequired
      onChange={(rating) => onChange(Number(rating))}
      orientation="horizontal"
      ref={(group: HTMLDivElement | null) => ref(group?.querySelector("input") ?? null)}
      validationBehavior="aria"
      value={value === undefined ? null : String(value)}
    >
      <Label>{messages.yourRating}</Label>
      <div className="flex gap-0.5">
        {RATINGS.map((rating) => (
          <Radio className="mt-0" key={rating} value={String(rating)}>
            <Radio.Content className="data-[focus-visible=true]:outline-accent rounded-lg p-1 data-[focus-visible=true]:outline-2 data-[focus-visible=true]:outline-solid">
              <RatingStar className="size-6.5" isFilled={rating <= (value ?? 0)} />
              <span className="sr-only">{messages.stars(rating)}</span>
            </Radio.Content>
          </Radio>
        ))}
      </div>
      <FieldError>{errorMessage}</FieldError>
    </RadioGroup>
  );
}

// --------------------------------------------------

function RatingStar({ isFilled, className }: { isFilled: boolean; className: string }) {
  return (
    <Star
      aria-hidden="true"
      className={cn(className, isFilled ? "text-accent fill-current" : "text-muted")}
    />
  );
}
