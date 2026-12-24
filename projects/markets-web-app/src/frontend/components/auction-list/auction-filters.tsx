import { Button, Disclosure, SearchField, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { ListFilter } from "lucide-react";
import { useState } from "react";
import { flushSync } from "react-dom";
import { useController } from "react-hook-form";

import { type AuctionSummary, auctionSummarySchema } from "../../../shared/contracts/auctions.ts";
import { useViewer } from "../../auth/viewer.tsx";
import { useMessages } from "../../i18n/language.ts";
import { auctionListMessages } from "../../i18n/messages/auction-list-messages.ts";
import { commonMessages } from "../../i18n/messages/common-messages.ts";
import { FormCheckbox, FormTextField, useSearchForm } from "../form.tsx";
import { Panel } from "../panel.tsx";
import { auctionFilterSchema, type AuctionSearch, toFilterInput } from "./auction-search.ts";

const AUCTION_STATUSES = auctionSummarySchema.entries.status.options;

/** 状態を1つも選ばないときに、押した状態で示す選択肢。 */
const ALL = "ALL";

/**
 * オークションの検索欄・絞り込み・状態の切替。
 * 検索欄と絞り込みは、ボタンかEnterで反映する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#一覧カード
 */
export function AuctionFilters({
  search,
  onChange,
}: {
  search: AuctionSearch;
  onChange: (search: AuctionSearch) => void;
}) {
  const messages = useMessages(auctionListMessages);
  const viewer = useViewer();
  const { q: _, status, page: __, ...panelSearch } = search;
  const [isExpanded, setIsExpanded] = useState(Object.values(panelSearch).some(Boolean));
  const form = useSearchForm({ schema: auctionFilterSchema, values: toFilterInput(search) });
  const { control } = form;
  const { field: word } = useController({ control, name: "q" });

  return (
    <search className="mb-5 grid grid-cols-1 gap-3">
      <form
        noValidate
        onSubmit={form.handleSubmit(
          (filter) => onChange({ ...filter, status }),
          // 失敗の後に、フォームが誤りの欄へフォーカスを移すため、先に表示しておく。
          () => flushSync(() => setIsExpanded(true)),
        )}
      >
        <Disclosure isExpanded={isExpanded} onExpandedChange={setIsExpanded}>
          <div className="flex flex-wrap gap-2">
            <SearchField
              aria-label={messages.word}
              className="min-w-60 flex-1"
              maxLength={100}
              name={word.name}
              onChange={word.onChange}
              value={word.value}
            >
              <SearchField.Group>
                <SearchField.SearchIcon />
                <SearchField.Input placeholder={messages.wordPlaceholder} ref={word.ref} />
                <SearchField.ClearButton />
              </SearchField.Group>
            </SearchField>
            <Button type="submit" variant="outline">
              {messages.search}
            </Button>
            <Button slot="trigger" variant="outline">
              <ListFilter aria-hidden="true" />
              {messages.filter}
            </Button>
          </div>
          <Disclosure.Content>
            <Panel className="mt-2">
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(200px,100%),1fr))] gap-3">
                {(["startsFrom", "startsTo", "endsFrom", "endsTo"] as const).map((name) => (
                  <FormTextField
                    control={control}
                    key={name}
                    label={messages[name]}
                    max="9999-12-31"
                    name={name}
                    type="date"
                  />
                ))}
                {(["priceMin", "priceMax"] as const).map((name) => (
                  <FormTextField
                    control={control}
                    inputMode="decimal"
                    key={name}
                    label={messages[name]}
                    name={name}
                  />
                ))}
                <FormTextField control={control} label={messages.criterion} name="criterion" />
              </div>
              {(viewer.status === "user" || search.watched) && (
                <FormCheckbox control={control} label={messages.watched} name="watched" />
              )}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" type="submit">
                  {messages.apply}
                </Button>
                <Button
                  onPress={() => {
                    // URLに反映していない入力も消す。
                    form.reset(toFilterInput({}));
                    onChange({});
                  }}
                  size="sm"
                  variant="ghost"
                >
                  {messages.clear}
                </Button>
              </div>
            </Panel>
          </Disclosure.Content>
        </Disclosure>
      </form>
      <StatusFilter
        onChange={(statuses) => onChange({ ...search, status: statuses })}
        status={status}
      />
    </search>
  );
}

/** 状態の切替。1つも選ばないときは、すべての状態を対象にする。 */
function StatusFilter({
  status = [],
  onChange,
}: {
  status: AuctionSummary["status"][] | undefined;
  onChange: (status: AuctionSummary["status"][] | undefined) => void;
}) {
  const messages = useMessages(auctionListMessages);
  const { auctionStatuses } = useMessages(commonMessages);
  return (
    <ToggleButtonGroup
      aria-label={messages.status}
      onSelectionChange={(keys) => {
        const isAllPressed = status.length > 0 && keys.has(ALL);
        const chosen = AUCTION_STATUSES.filter((key) => keys.has(key));
        onChange(isAllPressed || chosen.length === 0 ? undefined : chosen);
      }}
      selectedKeys={status.length > 0 ? status : [ALL]}
      selectionMode="multiple"
      size="sm"
    >
      <ToggleButton id={ALL}>{messages.allStatuses}</ToggleButton>
      {AUCTION_STATUSES.map((key) => (
        <ToggleButton id={key} key={key}>
          {auctionStatuses[key]}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}
