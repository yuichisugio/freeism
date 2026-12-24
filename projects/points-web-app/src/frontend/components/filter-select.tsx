import { ListBox, Select } from "@heroui/react";

/**
 * 一覧の絞り込み・並び順の選択肢の1つ。
 */
export interface FilterOption<TValue extends string> {
  value: TValue;
  label: string;
}

/**
 * 一覧の絞り込み・並び順を1つ選ぶ欄。
 * 名前は、選択肢の文言から分かるため、読み上げだけに残す。
 * 選んだ値は`onChange`で画面のURLへ書く。
 */
export function FilterSelect<TValue extends string>({
  label,
  value,
  options,
  onChange,
}: Readonly<{
  label: string;
  value: TValue;
  options: readonly FilterOption<TValue>[];
  onChange: (value: TValue) => void;
}>) {
  return (
    <Select
      aria-label={label}
      className="min-w-36 max-md:flex-1"
      value={value}
      onChange={(key) => {
        const option = options.find((item) => item.value === key);
        if (option !== undefined) onChange(option.value);
      }}
    >
      <Select.Trigger>
        <Select.Value />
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
  );
}
