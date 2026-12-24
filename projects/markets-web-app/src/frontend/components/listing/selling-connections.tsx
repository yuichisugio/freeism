import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import type { ComponentProps, ReactNode } from "react";
import type { Control } from "react-hook-form";

import type { PointsConnection } from "../../../shared/contracts/points-connections.ts";
import type { PointsProvider } from "../../../shared/contracts/points-providers.ts";
import { ApiError } from "../../api/api-client.ts";
import { saveReturnPath } from "../../auth/return-path.ts";
import { useMessages } from "../../i18n/language.ts";
import { listingMessages } from "../../i18n/messages/listing-messages.ts";
import { dataQuery } from "../../query/api-query.ts";
import { ButtonLink } from "../app-link.tsx";
import { FormSelect } from "../form.tsx";
import { EmptyMessage, QueryResult } from "../query-result.tsx";
import type { ListingFormValues } from "./listing-form.ts";

const connectionsQuery = dataQuery<PointsConnection[]>("session", "/me/points-connections");

/**
 * 出品に使えるPoints名義を取得して、中の表示へ渡す。
 * 有効な連携のうち、新しい出品を受け付ける接続先のものに限り、1つもなければ理由を案内する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#設定項目
 */
export function SellingConnections({
  children,
}: {
  children: (connections: [PointsConnection, ...PointsConnection[]]) => ReactNode;
}) {
  const messages = useMessages(listingMessages).connection;
  const connections = useQuery(connectionsQuery);
  const providers = useQuery(dataQuery<PointsProvider[]>("public", "/points-providers"));

  const describeMissing = (all: PointsConnection[]) => {
    if (all.length === 0) return { reason: messages.none, action: messages.link };
    return all.some(({ isActive }) => isActive)
      ? { reason: messages.notAccepted, action: messages.open }
      : { reason: messages.reauthorizationRequired, action: messages.reauthorize };
  };

  return (
    <QueryResult query={providers}>
      {(allProviders) => (
        <QueryResult query={connections}>
          {(all) => {
            const [first, ...others] = all.filter(
              ({ isActive, providerId }) =>
                isActive &&
                allProviders.some(
                  (provider) => provider.providerId === providerId && provider.acceptsNewAuctions,
                ),
            );
            if (first) return children([first, ...others]);
            const { reason, action } = describeMissing(all);
            return (
              <EmptyMessage>
                <p>{reason}</p>
                <PointsConnectionLink>{action}</PointsConnectionLink>
              </EmptyMessage>
            );
          }}
        </QueryResult>
      )}
    </QueryResult>
  );
}

/** 出品に使う名義の選択。選び直したときに、選んだパッケージと評価軸を`onChange`で外す。 */
export function ConnectionSelect({
  control,
  connections,
  onChange,
}: {
  control: Control<ListingFormValues, unknown, unknown>;
  connections: PointsConnection[];
  onChange: () => void;
}) {
  const messages = useMessages(listingMessages).connection;
  return (
    <FormSelect
      control={control}
      description={messages.description}
      label={messages.label}
      name="pointsConnectionId"
      onChange={onChange}
      options={connections.map((connection) => ({
        value: connection.pointsConnectionId,
        label: describeConnection(connection),
      }))}
    />
  );
}

/** 選んだ名義が使えなくなっていた失敗に添える、連携の画面へのリンク。 */
export function PointsLinkGuide({ error }: { error: Error | null }) {
  const messages = useMessages(listingMessages).connection;
  if (!(error instanceof ApiError) || error.code !== "POINTS_LINK_REQUIRED") return null;
  return (
    <PointsConnectionLink className="justify-self-start" variant="outline">
      {messages.open}
    </PointsConnectionLink>
  );
}

/** 確認で示す、選んだ名義の名前。 */
export function ConnectionName({ pointsConnectionId }: { pointsConnectionId: string }) {
  const { data } = useQuery(connectionsQuery);
  const connection = data?.find((other) => other.pointsConnectionId === pointsConnectionId);
  return connection && describeConnection(connection);
}

/** 連携の画面へのリンク。連携した後に戻れるように、今の画面を覚える。 */
function PointsConnectionLink(props: Omit<ComponentProps<typeof ButtonLink>, "href" | "onPress">) {
  const router = useRouter();
  return (
    <ButtonLink
      {...props}
      href="/settings/points-connection"
      onPress={() => saveReturnPath(router.state.location.href)}
    />
  );
}

/** 名義の表示。同じ接続先の名義は、PointsのIDで見分ける。 */
function describeConnection({ providerDisplayName, pointsUserId }: PointsConnection): string {
  return `${providerDisplayName} / ${pointsUserId}`;
}
