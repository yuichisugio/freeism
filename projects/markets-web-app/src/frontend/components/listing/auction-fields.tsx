import type { ReactNode } from "react";
import { type Control, useWatch } from "react-hook-form";

import {
  MAX_AUCTION_QUANTITY,
  MAX_EXTENSION_SECONDS,
  MAX_EXTENSIONS,
} from "../../../shared/schemas/auction.ts";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { listingMessages } from "../../i18n/messages/listing-messages.ts";
import { FormTextField } from "../form.tsx";
import { useDurationText } from "./duration.tsx";
import type { ListingFormValues } from "./listing-form.ts";

/** 年を4桁までに制限する、日時の入力欄の上限。 */
const LATEST_LOCAL_TIME = "9999-12-31T23:59";

/**
 * 出品1件の入力欄。出品フォームと編集の画面で使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#設定項目
 */
export function AuctionFields({
  control,
  index,
  savedPackageTick,
  children,
}: {
  control: Control<ListingFormValues, unknown, unknown>;
  /** フォームの中の、何件目の出品か。 */
  index: number;
  /** 入札ポイントを変えない編集で、即決価格の単位として示す額。 */
  savedPackageTick?: string | null;
  /** 入札に使うポイントの欄。 */
  children: ReactNode;
}) {
  const { fields, descriptions, range, extension, bidUnitOf } = useMessages(listingMessages);
  const name = `auctions.${index}` as const;
  const describeRange = (to: number) => range("1", formatNumber(to));
  return (
    <>
      <FormTextField control={control} label={fields.title} name={`${name}.title`} />
      <FormTextField
        control={control}
        description={descriptions.description}
        isMultiline
        label={fields.description}
        name={`${name}.description`}
      />
      <FormTextField
        control={control}
        description={descriptions.externalUrls}
        isMultiline
        label={fields.externalUrls}
        name={`${name}.externalUrls`}
      />
      {children}
      <div className="grid items-start gap-3 wide:grid-cols-3">
        <FormTextField
          control={control}
          description={describeRange(MAX_AUCTION_QUANTITY)}
          inputMode="numeric"
          label={fields.quantity}
          name={`${name}.quantity`}
        />
        <FormTextField
          control={control}
          label={fields.startsAt}
          max={LATEST_LOCAL_TIME}
          name={`${name}.startsAt`}
          type="datetime-local"
        />
        <FormTextField
          control={control}
          description={<PeriodLength control={control} index={index} />}
          label={fields.endsAt}
          max={LATEST_LOCAL_TIME}
          name={`${name}.endsAt`}
          type="datetime-local"
        />
      </div>
      <FormTextField
        control={control}
        description={
          savedPackageTick
            ? `${descriptions.perItem} / ${bidUnitOf(formatNumber(savedPackageTick))}`
            : descriptions.perItem
        }
        inputMode="decimal"
        label={fields.buyNowPrice}
        name={`${name}.buyNowPrice`}
      />
      <fieldset>
        <legend className="mb-2 font-medium">{extension}</legend>
        <div className="grid items-start gap-3 wide:grid-cols-3">
          <FormTextField
            control={control}
            description={describeRange(MAX_EXTENSION_SECONDS)}
            inputMode="numeric"
            label={fields.extensionThresholdSeconds}
            name={`${name}.extensionThresholdSeconds`}
          />
          <FormTextField
            control={control}
            description={describeRange(MAX_EXTENSION_SECONDS)}
            inputMode="numeric"
            label={fields.extensionDurationSeconds}
            name={`${name}.extensionDurationSeconds`}
          />
          <FormTextField
            control={control}
            description={describeRange(MAX_EXTENSIONS)}
            inputMode="numeric"
            label={fields.maxExtensions}
            name={`${name}.maxExtensions`}
          />
        </div>
      </fieldset>
    </>
  );
}

/** 入力中の開始から終了までの長さ。 */
function PeriodLength({
  control,
  index,
}: {
  control: Control<ListingFormValues, unknown, unknown>;
  index: number;
}) {
  const { period } = useMessages(listingMessages);
  const writeDuration = useDurationText();
  const [startsAt, endsAt] = useWatch({
    control,
    name: [`auctions.${index}.startsAt`, `auctions.${index}.endsAt`],
  });
  return Date.parse(startsAt) < Date.parse(endsAt) ? period(writeDuration(startsAt, endsAt)) : null;
}
