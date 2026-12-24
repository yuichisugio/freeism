import { Button, Description, Input, Label, TextField } from "@heroui/react";
import BigNumber from "bignumber.js";
import { Minus, Plus } from "lucide-react";
import type { ReactNode } from "react";
import {
  type Control,
  type FieldPathByValue,
  type FieldValues,
  useController,
} from "react-hook-form";

import { AMOUNT_PATTERN, normalizeAmount } from "../../../shared/utils/amount.ts";
import { useMessages } from "../../i18n/language.ts";
import { auctionDetailMessages } from "../../i18n/messages/auction-detail-messages.ts";
import { InputErrorMessage } from "../form.tsx";

/**
 * 決まった単位で増減できる、数の入力欄。
 * 金額の全桁を保つため、値は十進数文字列のまま持つ。
 */
export function StepField<Values extends FieldValues>({
  control,
  name,
  label,
  description,
  step,
  minimum,
  maximum,
}: {
  control: Control<Values, unknown, unknown>;
  name: FieldPathByValue<Values, string>;
  label: string;
  description?: ReactNode;
  step: string;
  minimum: string;
  maximum?: string;
}) {
  const messages = useMessages(auctionDetailMessages);
  const { field, fieldState } = useController({ control, name });
  const value = AMOUNT_PATTERN.test(field.value) ? new BigNumber(field.value) : null;
  // 単位の倍数でない値からは、隣の倍数へ動かす。
  const floor = value?.idiv(step).times(step);
  const previous = floor?.eq(value!) ? floor.minus(step) : floor;
  const next = floor?.plus(step);
  const change = (nextValue: BigNumber) => {
    const raised = BigNumber.max(nextValue, minimum);
    field.onChange(normalizeAmount(maximum ? BigNumber.min(raised, maximum) : raised));
  };

  return (
    <TextField
      fullWidth
      isInvalid={fieldState.invalid}
      name={field.name}
      onBlur={field.onBlur}
      onChange={field.onChange}
      value={field.value}
    >
      <Label>{label}</Label>
      <div className="flex gap-1.5">
        <Button
          aria-label={messages.decrease(label)}
          className="shrink-0"
          isDisabled={!value?.gt(minimum)}
          isIconOnly
          onPress={() => change(previous!)}
          variant="outline"
        >
          <Minus aria-hidden="true" />
        </Button>
        <Input
          autoComplete="off"
          className="min-w-0 flex-1 text-center tabular-nums"
          inputMode="decimal"
          ref={field.ref}
        />
        <Button
          aria-label={messages.increase(label)}
          className="shrink-0"
          isDisabled={maximum !== undefined && value?.gte(maximum)}
          isIconOnly
          onPress={() => change(next ?? new BigNumber(minimum))}
          variant="outline"
        >
          <Plus aria-hidden="true" />
        </Button>
      </div>
      {description && <Description>{description}</Description>}
      <InputErrorMessage code={fieldState.error?.message} />
    </TextField>
  );
}
