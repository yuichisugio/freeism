import { Button, Label, ListBox, Select } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import type { PointsConnection } from "../../../shared/contracts/points-connections.ts";
import type { PointsProvider } from "../../../shared/contracts/points-providers.ts";
import { apiPath } from "../../api/api-client.ts";
import { AuthError } from "../../auth/auth-client.ts";
import { ConfirmDialog } from "../../components/confirm-dialog.tsx";
import { FailureNotice } from "../../components/failure-notice.tsx";
import { Notice } from "../../components/notice.tsx";
import { useOneTimeSearch } from "../../components/one-time-search.ts";
import { Panel, Section, SummaryList } from "../../components/panel.tsx";
import { EmptyMessage, QueryResult } from "../../components/query-result.tsx";
import { BlockedFailure } from "../../components/settings/blocking-auctions.tsx";
import {
  LinkResult,
  linkResultSearchSchema,
  useStartLink,
} from "../../components/settings/link-account.tsx";
import { PointsConnectionCard } from "../../components/settings/points-connection-card.tsx";
import { SettingsPage } from "../../components/settings/settings-layout.tsx";
import { useMessages } from "../../i18n/language.ts";
import { settingsMessages } from "../../i18n/messages/settings-messages.ts";
import { useApiMutation } from "../../query/api-mutation.ts";
import { dataQuery } from "../../query/api-query.ts";

export const Route = createFileRoute("/settings/points-connection")({
  staticData: { access: "user", navigationPath: "/settings" },
  validateSearch: linkResultSearchSchema,
  component: PointsConnectionScreen,
});

/**
 * Points連携の一覧・開始・再認可・解除。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#points連携
 */
function PointsConnectionScreen() {
  const { pages, points: messages, unlink: unlinkLabel } = useMessages(settingsMessages);
  const connections = useQuery(dataQuery<PointsConnection[]>("session", "/me/points-connections"));
  const search = useOneTimeSearch(Route.useSearch());
  const link = useStartLink("/settings/points-connection");
  const [unlinkTarget, setUnlinkTarget] = useState<PointsConnection | null>(null);
  const unlink = useApiMutation<PointsConnection, void>(({ pointsConnectionId }) => ({
    method: "DELETE",
    path: apiPath`/me/points-connections/${pointsConnectionId}`,
  }));

  return (
    <SettingsPage title={pages.points}>
      {/* 次の操作を始めたら、前の結果は表示しない。 */}
      {link.isIdle && unlink.isIdle && (
        <LinkResult
          linkedMessage={messages.linked}
          linkedToOtherMessage={messages.linkedToOther}
          result={search}
        />
      )}
      {link.error &&
        (link.error instanceof AuthError && link.error.code === "DEPENDENCY_UNAVAILABLE" ? (
          <Notice status="danger">{messages.unavailable}</Notice>
        ) : (
          <FailureNotice error={link.error} />
        ))}
      {unlink.isSuccess && (
        <Notice isFocused status="success">
          <p>{messages.unlinked}</p>
          <p>{messages.consentNote}</p>
        </Notice>
      )}
      {unlink.error && <BlockedFailure error={unlink.error} />}
      <QueryResult query={connections}>
        {(items) =>
          items.length === 0 ? (
            <EmptyMessage>{messages.empty}</EmptyMessage>
          ) : (
            <div className="grid gap-3">
              {items.map((connection) => (
                <PointsConnectionCard
                  connection={connection}
                  isStarting={link.isPending}
                  key={connection.pointsConnectionId}
                  onReauthorize={() => link.mutate(connection.providerId)}
                  onUnlink={() => setUnlinkTarget(connection)}
                />
              ))}
            </div>
          )
        }
      </QueryResult>
      <Section title={messages.link}>
        <Panel>
          <LinkForm isPending={link.isPending} onStart={link.mutate} />
        </Panel>
      </Section>
      <ConfirmDialog
        confirmLabel={unlinkLabel}
        isOpen={unlinkTarget !== null}
        isPending={unlink.isPending}
        onCancel={() => setUnlinkTarget(null)}
        onConfirm={() =>
          unlinkTarget && unlink.mutate(unlinkTarget, { onSettled: () => setUnlinkTarget(null) })
        }
        title={messages.unlinkTitle}
      >
        {unlinkTarget && (
          <SummaryList
            items={[
              { term: messages.provider, detail: unlinkTarget.providerDisplayName },
              { term: messages.pointsUserId, detail: <code>{unlinkTarget.pointsUserId}</code> },
            ]}
          />
        )}
        <p>{messages.unlinkDescription}</p>
        <p>{messages.consentNote}</p>
      </ConfirmDialog>
    </SettingsPage>
  );
}

// --------------------------------------------------

/** 接続先の選択と、許可する内容の説明。 */
function LinkForm({
  isPending,
  onStart,
}: {
  isPending: boolean;
  onStart: (providerId: string) => void;
}) {
  const messages = useMessages(settingsMessages).points;
  const providers = useQuery(dataQuery<PointsProvider[]>("session", "/points-providers"));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  return (
    <QueryResult query={providers}>
      {(items) => {
        // 接続先が1つなら、選ぶ操作を省く。
        const providerId = selectedId ?? (items.length === 1 ? items[0]!.providerId : null);
        return (
          <>
            <Select
              fullWidth
              onChange={(key) => setSelectedId(String(key))}
              placeholder={messages.providerPlaceholder}
              value={providerId}
            >
              <Label>{messages.provider}</Label>
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {items.map(({ providerId: id, providerDisplayName }) => (
                    <ListBox.Item id={id} key={id} textValue={providerDisplayName}>
                      {providerDisplayName}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
            <p>{messages.scopes}</p>
            <dl className="grid gap-x-4 gap-y-1 wide:grid-cols-[auto_1fr]">
              <dt>
                <code>points:read</code>
              </dt>
              <dd className="text-muted max-wide:mb-2">{messages.readScope}</dd>
              <dt>
                <code>points:edit</code>
              </dt>
              <dd className="text-muted">{messages.editScope}</dd>
            </dl>
            <div className="flex justify-end">
              <Button
                isDisabled={providerId === null}
                isPending={isPending}
                onPress={() => providerId && onStart(providerId)}
              >
                {messages.start}
              </Button>
            </div>
          </>
        );
      }}
    </QueryResult>
  );
}
