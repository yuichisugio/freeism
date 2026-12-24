import type { AuctionDetail } from "../../../shared/contracts/auctions.ts";
import type { PointsConnection } from "../../../shared/contracts/points-connections.ts";
import { useMessages } from "../../i18n/language.ts";
import { auctionDetailMessages } from "../../i18n/messages/auction-detail-messages.ts";

/** このオークションの支払いに使えるPoints名義。 */
export interface Payers {
  /** 選べる名義。固定済みなら、その1つだけとする。 */
  options: PointsConnection[];
  /** 最初の入札か購入で、名義が決まっているか。 */
  isFixed: boolean;
}

/** 本人の連携から、オークションの接続先で使える名義を選ぶ。 */
export function findPayers(
  { viewer, providerId }: AuctionDetail,
  connections: PointsConnection[],
): Payers {
  const fixedId = viewer?.pointsConnectionId;
  return {
    isFixed: Boolean(fixedId),
    options: connections.filter(
      (connection) =>
        connection.isActive &&
        (fixedId
          ? connection.pointsConnectionId === fixedId
          : connection.providerId === providerId),
    ),
  };
}

/** 1つしかなければ、選んだ状態で始める。複数あれば、後から変えられないため、本人が選ぶ。 */
export function initialPayerId({ options }: Payers): string {
  return options.length === 1 ? options[0]!.pointsConnectionId : "";
}

/** 名義を選ぶ入力欄に渡す、文言と選択肢。 */
export function usePayerField({ options }: Payers) {
  const { payer } = useMessages(auctionDetailMessages);
  return {
    label: payer.label,
    description: payer.description,
    placeholder: payer.placeholder,
    options: options.map((connection) => ({
      value: connection.pointsConnectionId,
      label: describePayer(connection),
    })),
  };
}

/** 選んだ名義の表示。 */
export function PayerName({ payers, id }: { payers: Payers; id: string }) {
  const connection = payers.options.find(({ pointsConnectionId }) => pointsConnectionId === id);
  return connection && describePayer(connection);
}

function describePayer({ providerDisplayName, pointsUserId }: PointsConnection): string {
  return `${providerDisplayName}・${pointsUserId}`;
}
