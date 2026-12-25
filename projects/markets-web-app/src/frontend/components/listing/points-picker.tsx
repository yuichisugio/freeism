import { Button, Chip, SearchField } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { Package, X } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { type Control, useFieldArray, useFormState } from "react-hook-form";

import type { InputErrorCode } from "../../../shared/contracts/error-codes.ts";
import type { PointsItem } from "../../../shared/contracts/points-connections.ts";
import { apiPath } from "../../api/api-client.ts";
import { useMessages } from "../../i18n/language.ts";
import { errorMessages } from "../../i18n/messages/error-messages.ts";
import { listingMessages } from "../../i18n/messages/listing-messages.ts";
import { pageQuery } from "../../query/api-query.ts";
import { FormTextField } from "../form.tsx";
import { IdentityMark } from "../identity-mark.tsx";
import { PagedResult } from "../paged-result.tsx";
import type { ListingFormValues } from "./listing-form.ts";
import { PointsLinkGuide } from "./selling-connections.tsx";

/** 新しく選んだ項目の重み。2つ以上を選ぶと、入力欄で変えられる。 */
const INITIAL_WEIGHT = "1";

/**
 * 入札に使うパッケージと評価軸の選択。
 * 選んだ名義で候補を検索し、2つ以上を選んだら割合の重みを求める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#設定項目
 */
export function PointsPicker({
  control,
  index,
  pointsConnectionId,
}: {
  control: Control<ListingFormValues, unknown, unknown>;
  /** フォームの中の、何件目の出品か。 */
  index: number;
  pointsConnectionId: string;
}) {
  const messages = useMessages(listingMessages).points;
  const packages = useFieldArray({ control, name: `auctions.${index}.pointPackages` });
  const criteria = useFieldArray({ control, name: `auctions.${index}.evaluationCriteria` });
  const searchRef = useRef<HTMLInputElement>(null);
  const choices = [
    ...packages.fields.map(({ id, item }, position) => ({
      key: id,
      item,
      weightName: `auctions.${index}.pointPackages.${position}.weight` as const,
      remove: () => packages.remove(position),
    })),
    ...criteria.fields.map(({ id, item }, position) => ({
      key: id,
      item,
      weightName: `auctions.${index}.evaluationCriteria.${position}.weight` as const,
      remove: () => criteria.remove(position),
    })),
  ];

  const toggle = (item: PointsItem) => {
    const choice = choices.find((other) => other.item.id === item.id);
    if (choice) return choice.remove();
    if (item.type === "POINT_PACKAGE") {
      packages.append(
        { pointPackageId: item.id, weight: INITIAL_WEIGHT, item },
        { shouldFocus: false },
      );
    } else {
      criteria.append(
        { evaluationCriterionId: item.id, weight: INITIAL_WEIGHT, item },
        { shouldFocus: false },
      );
    }
  };

  return (
    <fieldset className="grid min-w-0 grid-cols-1 gap-2.5">
      <legend className="mb-2 font-medium">{messages.title}</legend>
      {choices.length > 0 && (
        <ItemList>
          {choices.map(({ key, item, weightName, remove }) => (
            <ItemRow item={item} key={key}>
              {choices.length > 1 && (
                <div className="w-20">
                  <FormTextField
                    control={control}
                    inputMode="numeric"
                    label={
                      <>
                        {messages.weight}
                        <span className="sr-only">{messages.weightOf(item.name)}</span>
                      </>
                    }
                    name={weightName}
                  />
                </div>
              )}
              <Button
                aria-label={messages.removeItem(item.name)}
                isIconOnly
                onPress={() => {
                  remove();
                  // 押したボタンがなくなるため、次に使う検索欄へフォーカスを移す。
                  searchRef.current?.focus();
                }}
                size="sm"
                variant="ghost"
              >
                <X aria-hidden="true" />
              </Button>
            </ItemRow>
          ))}
        </ItemList>
      )}
      <PointsSearch
        chosenIds={choices.map(({ item }) => item.id)}
        key={pointsConnectionId}
        onToggle={toggle}
        pointsConnectionId={pointsConnectionId}
        searchRef={searchRef}
      />
      <ChoiceError control={control} index={index} />
    </fieldset>
  );
}

// --------------------------------------------------

/** 候補の検索。検索のボタンかEnterを押したときだけ送る。 */
function PointsSearch({
  pointsConnectionId,
  chosenIds,
  onToggle,
  searchRef,
}: {
  pointsConnectionId: string;
  chosenIds: string[];
  onToggle: (item: PointsItem) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
}) {
  const messages = useMessages(listingMessages).points;
  const [word, setWord] = useState("");
  const [searched, setSearched] = useState<{ q?: string; page: number } | null>(null);
  const items = useQuery({
    ...pageQuery<PointsItem>(
      "session",
      apiPath`/me/points-connections/${pointsConnectionId}/search`,
      searched ?? {},
    ),
    enabled: searched !== null,
  });
  const search = () => setSearched({ q: word.trim() || undefined, page: 1 });

  return (
    <>
      <div className="flex gap-2">
        <SearchField
          aria-label={messages.word}
          className="min-w-0 flex-1"
          maxLength={100}
          onChange={setWord}
          onSubmit={search}
          value={word}
        >
          <SearchField.Group>
            <SearchField.SearchIcon />
            <SearchField.Input
              className="min-w-0"
              placeholder={messages.placeholder}
              ref={searchRef}
            />
            <SearchField.ClearButton />
          </SearchField.Group>
        </SearchField>
        <Button onPress={search} variant="outline">
          {messages.search}
        </Button>
      </div>
      {searched && (
        <div className="grid grid-cols-1 gap-2">
          <PagedResult
            emptyMessage={messages.empty}
            onPageChange={(page = 1) => setSearched({ ...searched, page })}
            query={items}
          >
            {(candidates) => (
              <ItemList>
                {candidates.map((item) => {
                  const isChosen = chosenIds.includes(item.id);
                  return (
                    <ItemRow item={item} key={item.id}>
                      <Button
                        aria-label={
                          isChosen ? messages.removeItem(item.name) : messages.addItem(item.name)
                        }
                        onPress={() => onToggle(item)}
                        size="sm"
                        variant={isChosen ? "ghost" : "outline"}
                      >
                        {isChosen ? messages.remove : messages.add}
                      </Button>
                    </ItemRow>
                  );
                })}
              </ItemList>
            )}
          </PagedResult>
          <PointsLinkGuide error={items.error} />
        </div>
      )}
    </>
  );
}

function ItemList({ children }: { children: ReactNode }) {
  return (
    <ul className="bg-background divide-separator border-separator divide-y rounded-2xl border">
      {children}
    </ul>
  );
}

/** パッケージか評価軸の1行。右端に操作を置く。 */
function ItemRow({ item, children }: { item: PointsItem; children: ReactNode }) {
  const messages = useMessages(listingMessages).points;
  const notes = [
    messages.types[item.type],
    item.description,
    item.buyNowEnabled === false && messages.noBuyNow,
  ].filter(Boolean);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
      {item.type === "POINT_PACKAGE" ? (
        <span className="bg-default grid size-7 shrink-0 place-items-center rounded-full">
          <Package aria-hidden="true" className="size-4" />
        </span>
      ) : (
        <IdentityMark id={item.id} name={item.name} />
      )}
      <div className="min-w-40 flex-1">
        <p className="wrap-anywhere">
          <bdi className="font-semibold">{item.name}</bdi>{" "}
          {!item.isPublic && <Chip>{messages.isPrivate}</Chip>}{" "}
          <code className="text-muted text-xs">{item.id}</code>
        </p>
        <p className="text-muted line-clamp-2 text-[13px] wrap-anywhere">{notes.join(" / ")}</p>
      </div>
      {children}
    </li>
  );
}

/** パッケージと評価軸を合わせた選択の誤り。1つも選んでいないことと、件数の誤りを示す。 */
function ChoiceError({
  control,
  index,
}: {
  control: Control<ListingFormValues, unknown, unknown>;
  index: number;
}) {
  const messages = useMessages(listingMessages).points;
  const inputErrors = useMessages(errorMessages).input;
  const { errors } = useFormState({ control });
  const { pointPackages, evaluationCriteria } = errors.auctions?.[index] ?? {};
  const code = [pointPackages, evaluationCriteria]
    .map((error) => error?.message ?? error?.root?.message)
    .find(Boolean);
  if (!code) return null;
  return (
    <p className="text-danger text-[13px]" role="alert">
      {code === "REQUIRED" ? messages.required : inputErrors[code as InputErrorCode]}
    </p>
  );
}
