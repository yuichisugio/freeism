import { Alert, cardVariants } from "@heroui/react";
import { type ReactNode, useId } from "react";
import { type Control, Controller, type FieldPath, type FieldValues } from "react-hook-form";

import { useMessages } from "../../i18n/messages";
import { ChoiceButtons } from "../choice-buttons";
import { DataTable } from "../data-table";

/**
 * 評価軸・パッケージの設定のフォームと確認で共通に使う部品。
 * @see ./criterion-form.tsx
 * @see ./package-form.tsx
 */

// --------------------------------------------------

/**
 * 入力欄をまとめる枠。
 */
export function FieldPanel({ children }: Readonly<{ children: ReactNode }>) {
  return <div className={cardVariants().base()}>{children}</div>;
}

/**
 * 横に2つ並べる入力欄。
 * スマートフォンの幅では縦に並べる。
 */
export function FieldPair({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="grid gap-4 md:grid-cols-2">{children}</div>;
}

/**
 * 公開範囲の切り替え。
 * 値は、公開するかの真偽値とする。
 */
export function VisibilityFormField<
  TValues extends FieldValues,
  TName extends FieldPath<TValues>,
  TOutput extends FieldValues,
>({ control, name }: Readonly<{ control: Control<TValues, unknown, TOutput>; name: TName }>) {
  const messages = useMessages();
  const labelId = useId();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <div className="flex min-w-0 flex-col gap-1">
          <span id={labelId} className="text-[13px] text-muted">
            {messages.criterionForm.visibility}
          </span>
          <ChoiceButtons
            aria-labelledby={labelId}
            value={field.value === true ? "PUBLIC" : "PRIVATE"}
            options={[
              { value: "PUBLIC", label: messages.criterionForm.public },
              { value: "PRIVATE", label: messages.criterionForm.private },
            ]}
            onChange={(value) => field.onChange(value === "PUBLIC")}
          />
        </div>
      )}
    />
  );
}

/**
 * 更新する設定の、項目ごとの変更前と変更後の表。
 */
export function SettingChangesTable({
  changes,
}: Readonly<{
  changes: readonly { label: string; before: ReactNode; after: ReactNode }[];
}>) {
  const messages = useMessages();
  return (
    <DataTable
      label={messages.manage.changes}
      columns={[
        { label: messages.manage.item },
        { label: messages.manage.before },
        { label: messages.manage.after },
      ]}
      rows={changes.map(({ label, before, after }) => ({
        key: label,
        cells: [label, before, after],
      }))}
    />
  );
}

/**
 * 確認の内容に添える、変更の影響の注意。
 */
export function CautionNotice({ title }: Readonly<{ title: string }>) {
  return (
    <Alert status="warning">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>{title}</Alert.Title>
      </Alert.Content>
    </Alert>
  );
}
