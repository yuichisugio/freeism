import { Alert } from "@heroui/react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { isResourceNotFound } from "../../api/api-client";
import { formatMessage, useMessages } from "../../i18n/messages";
import { type LinkTab, LinkTabs } from "../link-tabs";
import { LoadState } from "../load-state";
import { NotFoundPage } from "../not-found-page";
import { PageLayout } from "../page-layout";

/**
 * 管理画面の取得の`meta`のうち、対象の中の一覧のページ情報。
 */
type DetailPageMeta = { page: number; hasPrevious: boolean; hasNext: boolean };

/**
 * 評価軸・パッケージの管理画面の枠。
 * 本人のセッションで取得した対象の名前を見出しにし、管理のタブを並べて、選んだタブの内容を描く。
 * タブは、設定の画面と同じリンクのタブとし、各タブの`href`は同じ管理画面の`tab`のクエリを変える移動先とする。
 * 見つからない対象（存在しない・管理できない非公開の対象）は見つからない画面にし、管理できない公開の対象は権限がないことを示す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開プロフィールと本人の設定画面
 * @see ../../routes/criteria/$evaluationCriterionId/manage.test.tsx
 */
export function ManageLayout<
  TTarget extends { name: string; editable: boolean },
  TTab extends string,
>({
  title,
  query,
  tabs,
  selectedTab,
  children,
}: Readonly<{
  title: string;
  query: UseQueryResult<{ data: TTarget; meta: DetailPageMeta }>;
  tabs: readonly LinkTab<TTab>[];
  selectedTab: TTab;
  children: (target: TTarget, meta: DetailPageMeta) => ReactNode;
}>) {
  const messages = useMessages();
  if (isResourceNotFound(query.error)) return <NotFoundPage />;
  const name = query.data?.data.name;
  return (
    <PageLayout
      title={name === undefined ? title : formatMessage(messages.manage.titleOf, { name })}
    >
      <div className="mt-4">
        <LoadState query={query}>
          {({ data, meta }) =>
            data.editable ? (
              <LinkTabs label={messages.manage.tabs} tabs={tabs} selectedKey={selectedTab}>
                <div className="mt-2 flex flex-col gap-2">{children(data, meta)}</div>
              </LinkTabs>
            ) : (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>{messages.errorCodes.PERMISSION_DENIED}</Alert.Title>
                </Alert.Content>
              </Alert>
            )
          }
        </LoadState>
      </div>
    </PageLayout>
  );
}
