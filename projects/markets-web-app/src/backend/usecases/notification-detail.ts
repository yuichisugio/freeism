import type { NotificationRecord } from "./ports/notification-repository.ts";
import type { PointsProvider } from "./ports/points-provider.ts";

/**
 * 通知の対象の、現在の名前を求める。
 * 対象のないお知らせでは`null`を返す。
 * 設定から消えた接続先は、表示名の代わりに`providerId`を返す。
 */
export function describeNotificationTarget(
  { auction, providerId }: Pick<NotificationRecord, "auction" | "providerId">,
  pointsProviders: readonly PointsProvider[],
): { auctionTitle: string } | { providerDisplayName: string } | null {
  if (auction) return { auctionTitle: auction.title };
  if (providerId === null) return null;
  const provider = pointsProviders.find((candidate) => candidate.providerId === providerId);
  return { providerDisplayName: provider?.displayName ?? providerId };
}
