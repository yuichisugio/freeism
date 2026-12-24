import { Input, Label, ListBox, Select } from "@heroui/react";
import { type ReactNode, useId } from "react";
import type { RefCallBack } from "react-hook-form";

import { formatAmountForDisplay } from "../../shared/utils/amount-display";
import { formatMessage, useMessages } from "../i18n/messages";
import type { OwnPointItem } from "../query/viewer-queries";
import { TargetMark } from "./target-mark";

/**
 * React Hook Formの`field`のうち、入力欄へ渡す項目。
 */
interface ControlledField {
  name: string;
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  ref: RefCallBack | undefined;
}

/**
 * 交換と譲渡の、評価軸の選択と金額の入力。
 * 下に残高・使える額・最小単位を、右端に`action`を置く。
 * @see ../routes/settings/exchange.tsx
 * @see ../routes/settings/transfer.tsx
 */
export function CriterionAmountField({
  criterionLabel,
  criterionField,
  criterionError,
  amountLabel,
  amountField,
  amountError,
  items,
  options,
  action,
}: Readonly<{
  criterionLabel: string;
  criterionField: ControlledField;
  criterionError: string | undefined;
  amountLabel: string;
  amountField: ControlledField;
  amountError: string | undefined;
  items: readonly OwnPointItem[];
  options: readonly { value: string; label: string }[];
  action?: ReactNode;
}>) {
  const messages = useMessages();
  const { ref: criterionRef, value: criterionId, ...criterion } = criterionField;
  const { ref: amountRef, onChange: onAmountChange, ...amount } = amountField;
  const amountId = useId();
  const hintId = useId();
  const criterionErrorId = useId();
  const amountErrorId = useId();
  const item = items.find((candidate) => candidate.evaluationCriterionId === criterionId);
  return (
    <div className="px-4.5 py-4">
      <Label htmlFor={amountId} className="text-[13px] font-normal text-muted">
        {amountLabel}
      </Label>
      <div className="mt-1.5 flex items-center gap-3">
        <div className="flex max-w-1/2 min-w-0 items-center gap-2">
          {criterionId !== "" && (
            <TargetMark type="criterion" id={criterionId} name={item?.name ?? criterionId} />
          )}
          <Select
            aria-label={criterionLabel}
            aria-describedby={`${hintId} ${criterionErrorId}`}
            name={criterion.name}
            value={criterionId === "" ? null : criterionId}
            onChange={(key) => criterion.onChange(key === null ? "" : String(key))}
            onBlur={criterion.onBlur}
            isInvalid={criterionError !== undefined}
            validationBehavior="aria"
            className="max-w-50 min-w-0"
          >
            <Select.Trigger ref={criterionRef} className="font-semibold">
              <Select.Value className="truncate" />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {options.map((option) => (
                  <ListBox.Item key={option.value} id={option.value} textValue={option.label}>
                    {option.label}
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
        </div>
        <Input
          id={amountId}
          {...amount}
          ref={amountRef}
          onChange={(event) => onAmountChange(event.target.value)}
          inputMode="decimal"
          placeholder="0"
          autoComplete="off"
          aria-invalid={amountError !== undefined}
          aria-describedby={`${hintId} ${amountErrorId}`}
          className="min-w-0 flex-1 border-0 bg-transparent px-1 py-0 text-right text-[28px] font-semibold tracking-tight tabular-nums placeholder:text-muted/50 max-md:text-xl"
        />
      </div>
      <div className="mt-1.5 flex min-h-5.25 justify-between gap-3 text-[13px] text-muted tabular-nums">
        <span id={hintId}>
          {item?.balance !== undefined &&
            formatMessage(messages.exchange.balanceHint, {
              balance: formatAmountForDisplay(item.balance),
              spendable: formatAmountForDisplay(item.spendableBalance ?? "0"),
              unit: formatAmountForDisplay(item.minimumUnit),
            })}
        </span>
        {action}
      </div>
      <p id={criterionErrorId} className="text-[13px] text-danger">
        {criterionError}
      </p>
      <p id={amountErrorId} className="text-[13px] text-danger">
        {amountError}
      </p>
    </div>
  );
}
