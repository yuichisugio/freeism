import type { InputError } from "../../../shared/contracts/problem-details.ts";
import { ApiError } from "../../api/api-client.ts";
import { useMessages } from "../../i18n/language.ts";
import { listingMessages } from "../../i18n/messages/listing-messages.ts";
import type { ValidAuction } from "./listing-form.ts";

/** `auctions.0.pointPackages.1.weight`のような項目名を、出品の番号・項目・要素の番号に分ける。 */
const FIELD_PATTERN = /^(?:auctions\.(\d+)\.)?(\w+)(?:\.(\d+))?/;

/**
 * APIが返した誤りの項目名を、画面での名前にする対応を作る。
 * 2件以上の出品では番号を付け、パッケージと評価軸にはIDを添える。
 */
export function useListingFieldLabels(): (
  error: Error | null,
  auctions: ValidAuction[] | undefined,
) => Record<string, string> {
  const { fields, auctionField } = useMessages(listingMessages);
  return (error, auctions = []) => {
    const names = (error instanceof ApiError ? (error.problem?.errors ?? []) : []).flatMap(
      ({ field }: InputError) => field ?? [],
    );
    return Object.fromEntries(
      names.map((name) => {
        const [, auctionIndex = "0", field = "", itemIndex] = FIELD_PATTERN.exec(name) ?? [];
        const auction = auctions[Number(auctionIndex)];
        const itemId =
          field === "pointPackages"
            ? auction?.pointPackages[Number(itemIndex)]?.pointPackageId
            : field === "evaluationCriteria"
              ? auction?.evaluationCriteria[Number(itemIndex)]?.evaluationCriterionId
              : undefined;
        const label = [fields[field as keyof typeof fields] ?? name, itemId]
          .filter(Boolean)
          .join(" ");
        return [
          name,
          auctions.length > 1 && field !== "auctions"
            ? auctionField(Number(auctionIndex) + 1, label)
            : label,
        ];
      }),
    );
  };
}
