import { Button, Chip } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useId } from "react";

import type {
  PointBalance,
  PointsConnection,
} from "../../../shared/contracts/points-connections.ts";
import { ApiError, apiPath } from "../../api/api-client.ts";
import { useMessages } from "../../i18n/language.ts";
import { settingsMessages } from "../../i18n/messages/settings-messages.ts";
import { dataQuery } from "../../query/api-query.ts";
import { CopyButton } from "../copy-button.tsx";
import { Notice } from "../notice.tsx";
import { SummaryList } from "../panel.tsx";

/** Points連携の1件。接続先とPoints名義の組ごとに表示する。 */
export function PointsConnectionCard({
  connection,
  isStarting,
  onReauthorize,
  onUnlink,
}: {
  connection: PointsConnection;
  isStarting: boolean;
  onReauthorize: () => void;
  onUnlink: () => void;
}) {
  const { points: messages, unlink } = useMessages(settingsMessages);
  const { pointsConnectionId, providerDisplayName, pointsUserId } = connection;
  const headingId = useId();
  // Pointsの状態を、残高の取得で確かめる。
  const { error } = useQuery({
    ...dataQuery<PointBalance[]>(
      "session",
      apiPath`/me/points-connections/${pointsConnectionId}/balances`,
    ),
    enabled: connection.isActive,
  });
  const failureCode = error instanceof ApiError ? error.code : undefined;
  const isUnavailable = failureCode === "DEPENDENCY_UNAVAILABLE";
  // 認可がPointsの側で失効したことは、残高の取得で初めて分かることがある。
  const isActive = connection.isActive && failureCode !== "POINTS_LINK_REQUIRED";

  return (
    <article aria-labelledby={headingId} className="bg-surface-secondary rounded-3xl py-2">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        <h2 className="mr-auto text-base wrap-anywhere" id={headingId}>
          {providerDisplayName}
        </h2>
        <Chip color={isActive ? "success" : "warning"} size="sm" variant="soft">
          {isActive ? messages.active : messages.inactive}
        </Chip>
      </div>
      {isUnavailable && (
        <div className="px-4 py-2">
          <Notice status="warning">{messages.unavailable}</Notice>
        </div>
      )}
      <SummaryList
        items={[
          { term: messages.pointsUserId, detail: <Code>{pointsUserId}</Code> },
          {
            term: messages.connectionId,
            detail: <Code>{pointsConnectionId}</Code>,
          },
        ]}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
        {/* 連携のIDは、CSVの出品で使う。 */}
        <CopyButton text={pointsConnectionId}>{messages.copy}</CopyButton>
        {isActive ? (
          <Button onPress={onUnlink} size="sm" variant="danger-soft">
            {unlink}
          </Button>
        ) : (
          <Button isPending={isStarting} onPress={onReauthorize} size="sm">
            {messages.reauthorize}
          </Button>
        )}
      </div>
    </article>
  );
}

function Code({ children }: { children: string }) {
  return <code className="wrap-anywhere">{children}</code>;
}
