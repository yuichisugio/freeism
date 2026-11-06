import { Button, Label, SearchField } from "@heroui/react";
import { useState } from "react";

/**
 * 一覧の検索語の入力欄。
 * 入力中は画面のURLを変えず、Enterか検索のボタンで検索語を確定する。
 * 空白だけの検索語は、検索しない`undefined`とする。
 * URLの検索語が変わったら（ヘッダーの検索から移った場合や「戻る」など）、入力欄の内容を合わせる。
 * @see ../routes/search.tsx
 * @see ../routes/notifications/index.tsx
 */
export function SearchInput({
  q,
  label,
  placeholder,
  submitLabel,
  onSubmit,
}: Readonly<{
  q: string | undefined;
  label: string;
  placeholder: string;
  submitLabel: string;
  onSubmit: (q: string | undefined) => void;
}>) {
  const [input, setInput] = useState(q ?? "");
  // 作り直さずに描画中に状態を合わせ、入力欄のフォーカスを保つ。
  const [syncedQ, setSyncedQ] = useState(q);
  if (q !== syncedQ) {
    setSyncedQ(q);
    setInput(q ?? "");
  }
  const submit = () => onSubmit(input.trim() === "" ? undefined : input.trim());
  return (
    <div className="flex items-end gap-2">
      <SearchField value={input} onChange={setInput} onSubmit={submit} className="flex-1">
        <Label>{label}</Label>
        <SearchField.Group>
          <SearchField.SearchIcon />
          <SearchField.Input placeholder={placeholder} />
          <SearchField.ClearButton />
        </SearchField.Group>
      </SearchField>
      <Button onPress={submit}>{submitLabel}</Button>
    </div>
  );
}
