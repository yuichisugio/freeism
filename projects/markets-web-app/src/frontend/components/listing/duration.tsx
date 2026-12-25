import { useMessages } from "../../i18n/language.ts";
import { listingMessages } from "../../i18n/messages/listing-messages.ts";

/** 開始から終了までの長さを、日から秒までの0でない単位で書き表す関数を使う。 */
export function useDurationText(): (startsAt: string, endsAt: string) => string {
  const { duration } = useMessages(listingMessages);
  return (startsAt, endsAt) => {
    const seconds = Math.floor((Date.parse(endsAt) - Date.parse(startsAt)) / 1_000);
    const parts = [
      { count: Math.floor(seconds / 86_400), write: duration.days },
      { count: Math.floor(seconds / 3_600) % 24, write: duration.hours },
      { count: Math.floor(seconds / 60) % 60, write: duration.minutes },
      { count: seconds % 60, write: duration.seconds },
    ];
    return duration.total(
      parts.filter(({ count }) => count > 0).map(({ count, write }) => write(count)),
    );
  };
}
