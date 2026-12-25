import { ToggleButton, ToggleButtonGroup } from "@heroui/react";

/**
 * 決まった選択肢から1つを選ぶ、横に並んだ切り替え。
 * 必ず1つを選んだ状態とし、支援技術にはラジオボタンの組として伝える。
 * @see https://heroui.com/docs/react/components/toggle-button-group
 */
export function ChoiceButtons<TChoice extends string>({
  value,
  options,
  onChange,
  ...label
}: Readonly<
  ({ "aria-label": string } | { "aria-labelledby": string }) & {
    value: TChoice;
    options: readonly { value: TChoice; label: string }[];
    onChange: (value: TChoice) => void;
  }
>) {
  return (
    <ToggleButtonGroup
      {...label}
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={[value]}
      onSelectionChange={(keys) => {
        const selected = options.find((option) => keys.has(option.value));
        if (selected !== undefined) onChange(selected.value);
      }}
    >
      {options.map((option) => (
        <ToggleButton key={option.value} id={option.value}>
          {option.label}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}
