import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { settlementMessages } from "../../i18n/messages/settlement-messages.ts";

/** 1個当たりの額と数量。 */
export function PriceByQuantity({ price, quantity }: { price: string; quantity: number }) {
  const { priceByQuantity } = useMessages(settlementMessages);
  return (
    <strong className="tabular-nums wrap-anywhere">
      {priceByQuantity(formatNumber(price), formatNumber(quantity))}
    </strong>
  );
}
