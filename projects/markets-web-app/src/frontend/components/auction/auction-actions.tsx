import { Button } from "@heroui/react";
import { useState } from "react";

import type { AuctionDetail } from "../../../shared/contracts/auctions.ts";
import { apiPath } from "../../api/api-client.ts";
import { useViewer } from "../../auth/viewer.tsx";
import { useMessages } from "../../i18n/language.ts";
import { auctionDetailMessages } from "../../i18n/messages/auction-detail-messages.ts";
import { useApiMutation } from "../../query/api-mutation.ts";
import { ButtonLink } from "../app-link.tsx";
import { ConfirmDialog } from "../confirm-dialog.tsx";
import { FailureNotice } from "../failure-notice.tsx";
import { Notice } from "../notice.tsx";
import { useNow } from "../remaining-time.tsx";

/**
 * 出品の編集と取消の入口。
 * 出品者は開始前だけ、運営は終了前まで使える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#設定項目の更新
 */
export function AuctionActions({ auction }: { auction: AuctionDetail }) {
  const { actions } = useMessages(auctionDetailMessages);
  const viewer = useViewer();
  const now = useNow();
  const [isConfirming, setIsConfirming] = useState(false);
  const cancel = useApiMutation(() => ({
    method: "POST",
    path: apiPath`/auctions/${auction.auctionId}/cancellations`,
  }));

  const { status, startsAt, endsAt, seller, title } = auction;
  const user = viewer.status === "user" && !viewer.user.isClosed ? viewer.user : null;
  const isEditable =
    user?.userId === seller.userId && status === "SCHEDULED" && now < Date.parse(startsAt);
  const isCancellableByAdmin =
    user?.isAppAdmin === true &&
    (status === "SCHEDULED" || status === "OPEN") &&
    now < Date.parse(endsAt);

  const close = () => {
    cancel.reset();
    setIsConfirming(false);
  };

  return (
    <>
      {cancel.isSuccess && (
        <Notice isFocused status="success">
          {actions.cancelled}
        </Notice>
      )}
      {(isEditable || isCancellableByAdmin) && !cancel.isSuccess && (
        <div className="flex flex-wrap gap-2">
          {isEditable && (
            <ButtonLink
              href={apiPath`/auctions/${auction.auctionId}/edit`}
              size="sm"
              variant="outline"
            >
              {actions.edit}
            </ButtonLink>
          )}
          <Button
            className="text-danger"
            onPress={() => setIsConfirming(true)}
            size="sm"
            variant="ghost"
          >
            {isEditable ? actions.cancel : actions.cancelAsAdmin}
          </Button>
        </div>
      )}
      <ConfirmDialog
        confirmLabel={actions.cancel}
        isOpen={isConfirming}
        isPending={cancel.isPending}
        onCancel={close}
        onConfirm={() => cancel.mutate(undefined, { onSuccess: () => setIsConfirming(false) })}
        title={actions.cancelTitle(title)}
      >
        {status === "OPEN" && <p>{actions.noSettlement}</p>}
        <p>{actions.irreversible}</p>
        {cancel.error && <FailureNotice error={cancel.error} />}
      </ConfirmDialog>
    </>
  );
}
