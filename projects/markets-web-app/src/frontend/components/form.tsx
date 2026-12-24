import {
  Button,
  Checkbox,
  Description,
  FieldError,
  Input,
  Label,
  ListBox,
  Select,
  TextArea,
  TextField,
} from "@heroui/react";
import { valibotResolver } from "@hookform/resolvers/valibot";
import type { ComponentProps, ReactNode } from "react";
import {
  type Control,
  type DefaultValues,
  type FieldError as InputFieldError,
  type FieldPathByValue,
  type FieldValues,
  useController,
  useForm,
} from "react-hook-form";
import type * as v from "valibot";

import type { InputErrorCode } from "../../shared/contracts/error-codes.ts";
import { toInputErrorCode } from "../../shared/contracts/input-error-code.ts";
import { useMessages } from "../i18n/language.ts";
import { errorMessages } from "../i18n/messages/error-messages.ts";
import { useUnsavedGuard } from "./unsaved-changes.tsx";

/**
 * Valibotのスキーマで検証するフォーム。
 * 変更があれば、画面を離れる前に破棄を確認する。
 * 保存に成功して画面に残るときは、`form.reset(values)`で保存済みにする。
 * @example
 * const form = useValidatedForm({ schema, defaultValues: { title: "" } });
 * <form onSubmit={form.handleSubmit((values) => save.mutate(values))}>
 *   <FormTextField control={form.control} label={messages.title} name="title" />
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#入力フォーム表示補助
 */
export function useValidatedForm<Input extends FieldValues, Output>({
  schema,
  defaultValues,
}: {
  schema: v.GenericSchema<Input, Output>;
  defaultValues: DefaultValues<NoInfer<Input>>;
}) {
  const form = useForm<Input, unknown, Output>({
    defaultValues,
    // 1つの項目に誤りがあっても、開始と終了の前後のような、項目をまたぐ検証まで行う。
    criteriaMode: "all",
    resolver: valibotResolver(schema, { message: toFormErrorCode }),
  });
  useUnsavedGuard(form.formState.isDirty);
  return form;
}

/**
 * 一覧の検索条件のフォーム。
 * URLの条件が変わったら、入力も合わせる。
 * 検索条件は保存する内容ではないため、画面を離れる前に破棄を確認しない。
 */
export function useSearchForm<Input extends FieldValues, Output>({
  schema,
  values,
}: {
  schema: v.GenericSchema<Input, Output>;
  values: NoInfer<Input>;
}) {
  return useForm<Input, unknown, Output>({
    values,
    resolver: valibotResolver(schema, { message: toFormErrorCode }),
  });
}

interface FormFieldProps<Values extends FieldValues, Value> {
  control: Control<Values, unknown, unknown>;
  name: FieldPathByValue<Values, Value>;
  label: ReactNode;
  description?: ReactNode;
  isDisabled?: boolean;
}

/** 1行か複数行の文字の入力欄。数や金額も、文字列のまま持つ。 */
export function FormTextField<Values extends FieldValues>({
  control,
  name,
  label,
  description,
  isDisabled,
  isMultiline = false,
  ...inputProps
}: FormFieldProps<Values, string | undefined> & { isMultiline?: boolean } & Pick<
    ComponentProps<"input">,
    "type" | "inputMode" | "placeholder" | "autoComplete" | "max"
  >) {
  const { field, fieldState } = useController({ control, name });
  const { type, max, ...sharedProps } = inputProps;
  return (
    <TextField
      fullWidth
      isDisabled={isDisabled}
      isInvalid={fieldState.invalid}
      name={field.name}
      onBlur={field.onBlur}
      onChange={field.onChange}
      value={field.value ?? ""}
    >
      <Label>{label}</Label>
      {isMultiline ? (
        <TextArea ref={field.ref} rows={5} {...sharedProps} />
      ) : (
        <Input max={max} ref={field.ref} type={type} {...sharedProps} />
      )}
      {description && <Description>{description}</Description>}
      <InputErrorMessage code={findErrorCode(fieldState.error)} />
    </TextField>
  );
}

/** 選択肢から1つを選ぶ入力欄。 */
export function FormSelect<Values extends FieldValues>({
  control,
  name,
  label,
  description,
  isDisabled,
  placeholder,
  options,
  onChange,
}: FormFieldProps<Values, string | undefined> & {
  placeholder?: string;
  /** 選び直したときに、ほかの項目も変える場合に使う。 */
  onChange?: () => void;
  options: { value: string; label: string }[];
}) {
  const { field, fieldState } = useController({ control, name });
  return (
    <Select
      fullWidth
      isDisabled={isDisabled}
      isInvalid={fieldState.invalid}
      name={field.name}
      onBlur={field.onBlur}
      onChange={(value) => {
        field.onChange(value);
        onChange?.();
      }}
      placeholder={placeholder}
      value={field.value || null}
    >
      <Label>{label}</Label>
      <Select.Trigger ref={field.ref}>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      {description && <Description>{description}</Description>}
      <InputErrorMessage code={fieldState.error?.message} />
      <Select.Popover>
        <ListBox>
          {options.map((option) => (
            <ListBox.Item id={option.value} key={option.value} textValue={option.label}>
              {option.label}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}

/** チェックで有効にする入力欄。 */
export function FormCheckbox<Values extends FieldValues>({
  control,
  name,
  label,
  description,
  isDisabled,
}: FormFieldProps<Values, boolean | undefined>) {
  const { field, fieldState } = useController({ control, name });
  return (
    <Checkbox
      isDisabled={isDisabled}
      isInvalid={fieldState.invalid}
      isSelected={Boolean(field.value)}
      name={field.name}
      onBlur={field.onBlur}
      onChange={field.onChange}
    >
      <Checkbox.Content>
        <Checkbox.Control>
          <Checkbox.Indicator />
        </Checkbox.Control>
        {label}
      </Checkbox.Content>
      {description && <Description>{description}</Description>}
      <InputErrorMessage code={fieldState.error?.message} />
    </Checkbox>
  );
}

/** フォームを送るボタン。送信中も、フォーカスを保つ。 */
export function SubmitButton({ isPending, children }: { isPending: boolean; children: ReactNode }) {
  return (
    <Button isPending={isPending} type="submit">
      {children}
    </Button>
  );
}

// --------------------------------------------------

/**
 * フォームの検証エラーを、入力エラーのコードにする。
 * 表示言語を切り替えたときも訳し直せるように、文ではなくコードで持つ。
 * 空の入力欄は、書式や長さの誤りではなく、入力を求める。
 */
function toFormErrorCode(issue: v.BaseIssue<unknown>): InputErrorCode {
  return issue.input === "" ? "REQUIRED" : toInputErrorCode(issue);
}

/** 1つの入力欄に複数の値を並べて書く項目では、値ごとの誤りの最初の1つを、入力欄の誤りとする。 */
function findErrorCode(error: InputFieldError | undefined): string | undefined {
  return Array.isArray(error)
    ? (error as (InputFieldError | undefined)[]).find(Boolean)?.message
    : error?.message;
}

/** `useValidatedForm()`の誤りは、メッセージに入力エラーのコードを持つ。 */
export function InputErrorMessage({ code }: { code: string | undefined }) {
  const messages = useMessages(errorMessages).input;
  return <FieldError>{code && messages[code as InputErrorCode]}</FieldError>;
}
