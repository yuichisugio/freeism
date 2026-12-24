import { useEffect, useState } from "react";

import type { AuctionSummary } from "../../shared/contracts/auctions.ts";
import { useMessages } from "../i18n/language.ts";
import { commonMessages } from "../i18n/messages/common-messages.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 残り時間を、注意の色で示し始める長さ。 */
const ENDING_SOON = 6 * HOUR;

interface RemainingTimeProps extends Pick<AuctionSummary, "status" | "startsAt" | "endsAt"> {
  /** 即時購入の結果を待っているか。詳細の画面だけで分かる。 */
  isBuyNowPending?: boolean;
}

/**
 * オークションの開始か終了までの時間。
 * 絶対の日時は、`DateTime`で必ず並べて示す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#入札
 */
export function RemainingTime({
  status,
  startsAt,
  endsAt,
  isBuyNowPending = false,
}: RemainingTimeProps) {
  const { remaining } = useMessages(commonMessages);
  const now = useNow();
  const formatDuration = (milliseconds: number) => {
    const days = Math.floor(milliseconds / DAY);
    const hours = Math.floor((milliseconds % DAY) / HOUR);
    const minutes = Math.floor((milliseconds % HOUR) / MINUTE);
    // 大きい方から2つの単位で示す。
    const parts = [
      days > 0 && remaining.days(days),
      hours > 0 && remaining.hours(hours),
      days === 0 && minutes > 0 && remaining.minutes(minutes),
    ].filter(Boolean);
    return parts.join("").trimEnd() || remaining.lessThanMinute;
  };

  if (status === "CANCELLED") return remaining.cancelled;
  if (status === "CLOSING") return remaining.ended;
  if (status === "SCHEDULED") {
    return remaining.untilStart(formatDuration(Math.max(Date.parse(startsAt) - now, 0)));
  }
  const untilEnd = Date.parse(endsAt) - now;
  if (untilEnd <= 0) return isBuyNowPending ? remaining.waitingBuyNow : remaining.ended;
  return (
    <span className={untilEnd < ENDING_SOON ? "text-danger font-semibold" : undefined}>
      {remaining.untilEnd(formatDuration(untilEnd))}
    </span>
  );
}

// --------------------------------------------------

/** 1秒ごとに進む、現在の時刻。 */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
