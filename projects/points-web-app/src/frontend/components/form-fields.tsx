import {
  Description,
  FieldError,
  Input,
  Label,
  ListBox,
  Radio,
  RadioGroup,
  Select,
  Switch,
  TextArea,
  TextField,
} from "@heroui/react";
import {
  type Control,
  Controller,
  type FieldPath,
  type FieldValues,
  type PathValue,
} from "react-hook-form";

import { formErrorText } from "../i18n/field-errors";
import { useMessages } from "../i18n/messages";

/**
 * React Hook Formの入力状態を、HeroUIの入力欄と誤りの表示につなぐ部品。
 * 検証はValibot resolverで行い、誤りはコードの日英の辞書で表示する。
 * 入力欄の検証の表示は`validationBehavior="aria"`とし、ブラウザ標準の検証の吹き出しを出さない。
 * `control`は、検証で変換した値の型`TOutput`を持つ`useForm()`のものを受け取る。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#入力フォーム表示補助
 */

// --------------------------------------------------

/**
 * 文字列の項目の入力欄。
 * `multiline`で複数行の入力欄にする。
 * 誤りがあれば誤りを、なければ`description`を入力欄の下に表示する。
 */
export function TextFormField<
  TValues extends FieldValues,
  TName extends FieldPath<TValues>,
  TOutput extends FieldValues,
>({
  control,
  name,
  label,
  description,
  multiline = false,
  inputMode,
}: Readonly<{
  control: Control<TValues, unknown, TOutput>;
  name: TName;
  label: string;
  description?: string;
  multiline?: boolean;
  inputMode?: "decimal" | "numeric" | "text";
}>) {
  const messages = useMessages();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const error = formErrorText(fieldState.error, messages);
        return (
          <TextField
            name={field.name}
            value={String(field.value ?? "")}
            onChange={field.onChange}
            onBlur={field.onBlur}
            isInvalid={error !== undefined}
            validationBehavior="aria"
            className="w-full"
          >
            <Label>{label}</Label>
            {multiline ? (
              <TextArea ref={field.ref} rows={4} />
            ) : (
              <Input ref={field.ref} inputMode={inputMode} />
            )}
            {error === undefined ? (
              description !== undefined && <Description>{description}</Description>
            ) : (
              <FieldError>{error}</FieldError>
            )}
          </TextField>
        );
      }}
    />
  );
}

/**
 * 真偽値の項目のスイッチ。
 */
export function SwitchFormField<
  TValues extends FieldValues,
  TName extends FieldPath<TValues>,
  TOutput extends FieldValues,
>({
  control,
  name,
  label,
  isDisabled = false,
}: Readonly<{
  control: Control<TValues, unknown, TOutput>;
  name: TName;
  label: string;
  isDisabled?: boolean;
}>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <Switch
          name={field.name}
          isSelected={field.value === true}
          onChange={field.onChange}
          isDisabled={isDisabled}
        >
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
          <Switch.Content>
            <Label>{label}</Label>
          </Switch.Content>
        </Switch>
      )}
    />
  );
}

/**
 * 決まった選択肢から1つを選ぶ項目。
 */
export function RadioFormField<
  TValues extends FieldValues,
  TName extends FieldPath<TValues>,
  TOutput extends FieldValues,
  TChoice extends PathValue<TValues, TName> & string,
>({
  control,
  name,
  label,
  options,
}: Readonly<{
  control: Control<TValues, unknown, TOutput>;
  name: TName;
  label: string;
  options: readonly { value: TChoice; label: string }[];
}>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <RadioGroup name={field.name} value={field.value as string} onChange={field.onChange}>
          <Label>{label}</Label>
          {options.map((option) => (
            <Radio key={option.value} value={option.value}>
              <Radio.Content>
                <Radio.Control>
                  <Radio.Indicator />
                </Radio.Control>
                {option.label}
              </Radio.Content>
            </Radio>
          ))}
        </RadioGroup>
      )}
    />
  );
}

/**
 * 選択肢から1つを選ぶ項目。
 * 選択肢にない値（URLで受け取ったIDなど）は、呼び出し側で選択肢に加える。
 */
export function SelectFormField<
  TValues extends FieldValues,
  TName extends FieldPath<TValues>,
  TOutput extends FieldValues,
>({
  control,
  name,
  label,
  options,
  description,
}: Readonly<{
  control: Control<TValues, unknown, TOutput>;
  name: TName;
  label: string;
  options: readonly { value: string; label: string }[];
  description?: string;
}>) {
  const messages = useMessages();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const error = formErrorText(fieldState.error, messages);
        return (
          <Select
            name={field.name}
            value={field.value === "" ? null : (field.value as string)}
            onChange={(key) => field.onChange(key ?? "")}
            onBlur={field.onBlur}
            isInvalid={error !== undefined}
            validationBehavior="aria"
            className="w-full sm:w-80"
          >
            <Label>{label}</Label>
            <Select.Trigger ref={field.ref}>
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            {error === undefined ? (
              description !== undefined && <Description>{description}</Description>
            ) : (
              <FieldError>{error}</FieldError>
            )}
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
        );
      }}
    />
  );
}
