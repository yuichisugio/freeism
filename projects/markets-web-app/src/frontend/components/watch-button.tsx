import { cn, ToggleButton } from "@heroui/react";
import { Star } from "lucide-react";

import { apiPath } from "../api/api-client.ts";
import { useLogin } from "../auth/login-modal.tsx";
import { useMessages } from "../i18n/language.ts";
import { watchlistMessages } from "../i18n/messages/watchlist-messages.ts";
import { useApiMutation } from "../query/api-mutation.ts";
import { FailureNotice } from "./failure-notice.tsx";

/**
 * ウォッチリストへの追加と解除を切り替える星。
 * 未ログインでは、押すとログインを案内する。
 * @example <AuctionCard action={<WatchButton {...auction} />} auction={auction} />
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#一覧と詳細のapi
 */
export function WatchButton({
  auctionId,
  title,
  isWatched,
  onLeave,
}: {
  auctionId: string;
  title: string;
  /** 未ログインでは`null`とする。 */
  isWatched: boolean | null;
  /** 解除するとカードがなくなる一覧で、フォーカスを引き取る。 */
  onLeave?: (() => void) | undefined;
}) {
  const messages = useMessages(watchlistMessages);
  const openLogin = useLogin();
  const watch = useApiMutation<boolean>((shouldWatch) => ({
    method: shouldWatch ? "PUT" : "DELETE",
    path: apiPath`/me/watchlist/${auctionId}`,
  }));
  // 送信中と、取得し直した内容が届くまでは、押した結果を先に示す。
  const isSelected = watch.isPending || watch.isSuccess ? watch.variables : Boolean(isWatched);

  return (
    <div className="relative">
      <ToggleButton
        aria-label={messages.watch(title)}
        isIconOnly
        isSelected={isSelected}
        onChange={(shouldWatch) => {
          if (isWatched === null) openLogin();
          else if (!watch.isPending)
            watch.mutate(shouldWatch, { onSuccess: shouldWatch ? undefined : onLeave });
        }}
        size="sm"
        variant="ghost"
      >
        <Star aria-hidden="true" className={cn("size-5", isSelected && "fill-current")} />
      </ToggleButton>
      {watch.error && (
        <div className="absolute top-full right-0 z-1 mt-1 w-60">
          <FailureNotice error={watch.error} />
        </div>
      )}
    </div>
  );
}
