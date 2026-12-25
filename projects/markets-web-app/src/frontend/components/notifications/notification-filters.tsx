import {
  Button,
  Checkbox,
  CheckboxGroup,
  Disclosure,
  SearchField,
  ToggleButton,
  ToggleButtonGroup,
} from "@heroui/react";
import { ListFilter } from "lucide-react";
import { type FormEvent, useState } from "react";

import { type Notification, notificationSchema } from "../../../shared/contracts/notifications.ts";
import { useMessages } from "../../i18n/language.ts";
import { notificationMessages } from "../../i18n/messages/notification-messages.ts";

type NotificationType = Notification["notificationType"];

/** 通知の一覧の、URLに書く条件。省いた条件は、すべてを対象とする。 */
export interface NotificationFilter {
  read?: "UNREAD" | "READ";
  types?: NotificationType[];
  q?: string;
}

const NOTIFICATION_TYPES = notificationSchema.entries.notificationType.options;

/** 通知の一覧の絞り込みと検索。 */
export function NotificationFilters({
  filter: { read, types = [], q = "" },
  onChange,
}: {
  filter: NotificationFilter;
  onChange: (changes: NotificationFilter) => void;
}) {
  const messages = useMessages(notificationMessages);
  return (
    <Disclosure className="mb-4">
      <div className="flex flex-wrap items-center gap-2">
        <ToggleButtonGroup
          aria-label={messages.readState}
          disallowEmptySelection
          onSelectionChange={([key]) =>
            onChange({ read: key === "UNREAD" || key === "READ" ? key : undefined })
          }
          selectedKeys={[read ?? "ALL"]}
          selectionMode="single"
        >
          <ToggleButton id="ALL">{messages.all}</ToggleButton>
          <ToggleButton id="UNREAD">{messages.unread}</ToggleButton>
          <ToggleButton id="READ">{messages.read}</ToggleButton>
        </ToggleButtonGroup>
        <WordSearch onSearch={(word) => onChange({ q: word || undefined })} word={q} />
        <Button slot="trigger" variant="outline">
          <ListFilter aria-hidden="true" />
          {types.length > 0 ? messages.chosenTypes(types.length) : messages.type}
        </Button>
      </div>
      <Disclosure.Content>
        <CheckboxGroup
          aria-label={messages.type}
          className="bg-surface-secondary mt-2 grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3 rounded-3xl p-4.5"
          onChange={(values) =>
            onChange({ types: values.length > 0 ? (values as NotificationType[]) : undefined })
          }
          value={types}
        >
          {NOTIFICATION_TYPES.map((type) => (
            <Checkbox key={type} value={type}>
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                {messages.types[type]}
              </Checkbox.Content>
            </Checkbox>
          ))}
        </CheckboxGroup>
      </Disclosure.Content>
    </Disclosure>
  );
}

/** 検索語の入力欄。URLの検索語が変わったら、入力の内容も合わせる。 */
function WordSearch({ word, onSearch }: { word: string; onSearch: (word: string) => void }) {
  const messages = useMessages(notificationMessages);
  const [input, setInput] = useState(word);
  const [searchedWord, setSearchedWord] = useState(word);
  if (word !== searchedWord) {
    setSearchedWord(word);
    setInput(word);
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSearch(input.trim());
  };

  return (
    <search className="min-w-60 flex-1">
      <form className="flex gap-2" onSubmit={submit}>
        <SearchField
          aria-label={messages.searchLabel}
          className="min-w-0"
          fullWidth
          maxLength={100}
          onChange={setInput}
          onClear={() => onSearch("")}
          value={input}
        >
          <SearchField.Group>
            <SearchField.SearchIcon />
            <SearchField.Input placeholder={messages.searchPlaceholder} />
            <SearchField.ClearButton />
          </SearchField.Group>
        </SearchField>
        <Button type="submit" variant="outline">
          {messages.search}
        </Button>
      </form>
    </search>
  );
}
