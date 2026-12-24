import { Checkbox, CheckboxGroup } from "@heroui/react";

/**
 * 一覧を種類で絞り込む、横に並んだチェックボックス。
 * 組の名前は、選択肢の文言から分かるため、読み上げだけに残す。
 * 1つも選ばない状態は、種類で絞り込まない状態とする。
 * @see ../routes/search.tsx
 * @see ../routes/notifications/index.tsx
 */
export function TypeFilter<TType extends string>({
  label,
  types,
  labels,
  value,
  onChange,
}: Readonly<{
  label: string;
  types: readonly TType[];
  labels: Record<TType, string>;
  value: TType[] | undefined;
  onChange: (values: string[]) => void;
}>) {
  return (
    <CheckboxGroup
      aria-label={label}
      value={value ?? []}
      onChange={onChange}
      className="flex flex-row flex-wrap gap-x-4.5 gap-y-2 *:mt-0!"
    >
      {types.map((type) => (
        <Checkbox key={type} value={type}>
          <Checkbox.Content>
            <Checkbox.Control>
              <Checkbox.Indicator />
            </Checkbox.Control>
            {labels[type]}
          </Checkbox.Content>
        </Checkbox>
      ))}
    </CheckboxGroup>
  );
}
