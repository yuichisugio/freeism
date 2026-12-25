import { apiPath } from "../../api/api-client.ts";
import { useMessages } from "../../i18n/language.ts";
import { settlementMessages } from "../../i18n/messages/settlement-messages.ts";
import { CopyButton } from "../copy-button.tsx";

/**
 * 落札を示すバッジのMarkdownをコピーするボタン。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開api--shieldsioのバッジ
 */
export function BadgeCopyButton({
  auctionId,
  winnerUserId,
}: {
  auctionId: string;
  winnerUserId: string;
}) {
  const { badge } = useMessages(settlementMessages);
  const badgeUrl = `${location.origin}/api/v1${apiPath`/auctions/${auctionId}/winners/${winnerUserId}/badge`}`;
  const imageUrl = `https://img.shields.io/endpoint?url=${encodeURIComponent(badgeUrl)}`;
  return <CopyButton text={`![${badge.alt}](${imageUrl})`}>{badge.copy}</CopyButton>;
}
