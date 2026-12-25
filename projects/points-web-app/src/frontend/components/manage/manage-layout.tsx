import { buttonVariants } from "@heroui/react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link, linkOptions, type LinkOptions } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { isResourceNotFound } from "../../api/api-client";
import { formatMessage, useMessages } from "../../i18n/messages";
import { type LinkTab, LinkTabs } from "../link-tabs";
import { LoadState } from "../load-state";
import { NotFoundPage } from "../not-found-page";
import { PageLayout } from "../page-layout";
import { PermissionDenied } from "../permission-denied";
import { TargetMark } from "../target-mark";

/**
 * 管理画面の取得の`meta`のうち、対象の中の一覧のページ情報。
 */
type DetailPageMeta = { page: number; hasPrevious: boolean; hasNext: boolean };

/**
 * 評価軸・パッケージの管理画面の枠。
 * 本人のセッションで取得した対象の名前を見出しにし、管理のタブを並べて、選んだタブの内容を描く。
 * 公開プロフィールへのリンクは、管理者にも非公開の対象の公開プロフィールが見つからないため、公開の対象だけに置く。
 * タブは、設定の画面と同じリンクのタブとし、各タブの`href`は同じ管理画面の`tab`のクエリを変える移動先とする。
 * 見つからない対象（存在しない・管理できない非公開の対象）は見つからない画面にし、管理できない公開の対象は権限がないことを示す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開プロフィールと本人の設定画面
 * @see ../../routes/criteria/$evaluationCriterionId/manage.test.tsx
 */
export function ManageLayout<
  TTarget extends { id: string; name: string; editable: boolean; isPublic: boolean },
  TTab extends string,
>({
  title,
  type,
  profileLink,
  query,
  tabs,
  selectedTab,
  children,
}: Readonly<{
  title: string;
  type: "criterion" | "package";
  profileLink: LinkOptions;
  query: UseQueryResult<{ data: TTarget; meta: DetailPageMeta }>;
  tabs: readonly LinkTab<TTab>[];
  selectedTab: TTab;
  children: (target: TTarget, meta: DetailPageMeta) => ReactNode;
}>) {
  const messages = useMessages();
  if (isResourceNotFound(query.error)) return <NotFoundPage />;
  const target = query.data?.data;
  return (
    <PageLayout
      title={
        target === undefined ? title : formatMessage(messages.manage.titleOf, { name: target.name })
      }
      back={{
        link: linkOptions({ to: "/settings/managed" }),
        label: messages.pageTitles.managed,
      }}
      mark={
        target !== undefined && (
          <span className="mt-1">
            <TargetMark type={type} id={target.id} name={target.name} />
          </span>
        )
      }
      actions={
        target?.isPublic === true && (
          <Link {...profileLink} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            {messages.manage.viewProfile}
          </Link>
        )
      }
    >
      <LoadState query={query}>
        {({ data, meta }) =>
          data.editable ? (
            <LinkTabs label={messages.manage.tabs} tabs={tabs} selectedKey={selectedTab}>
              <div className="flex flex-col gap-7">{children(data, meta)}</div>
            </LinkTabs>
          ) : (
            <PermissionDenied />
          )
        }
      </LoadState>
    </PageLayout>
  );
}
