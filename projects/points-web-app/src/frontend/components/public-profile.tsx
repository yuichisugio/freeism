import { Alert, Card } from "@heroui/react";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { Admin } from "../../shared/contracts/person";
import { displayUserName } from "../i18n/display-names";
import { formatDateTime } from "../i18n/format";
import { formatMessage, useMessages } from "../i18n/messages";
import { CopyButton } from "./copy-button";
import { Row, RowList } from "./row-list";
import { ExternalLink, FieldList, ProfileSection } from "./target-display";
import { TargetMark } from "./target-mark";

/**
 * 評価軸・パッケージ・利用者のプロフィールの画面に共通の、本文の配置と区画。
 * @see ../routes/criteria/$evaluationCriterionId/index.tsx
 * @see ../routes/package/$pointPackageId/index.tsx
 * @see ../routes/user-profile/$userId.tsx
 */

// --------------------------------------------------

/**
 * 見出しの下の説明。
 * 入力した改行を保つ。
 */
export function ProfileDescription({ children }: Readonly<{ children: string }>) {
  return <p className="mt-1 max-w-[62ch] whitespace-pre-wrap text-muted">{children}</p>;
}

/**
 * 主な内容と、基本情報などの補足の2列。
 * 幅が足りなければ、主な内容を先にして1列に並べる。
 * 補足の列は狭いため、項目名と値の一覧の項目名を折り返す。
 */
export function ProfileColumns({
  aside,
  children,
}: Readonly<{ aside: ReactNode; children: ReactNode }>) {
  return (
    <div className="grid items-start gap-x-8 gap-y-7 min-[1100px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-7">{children}</div>
      <div className="flex min-w-0 flex-col gap-7 [&_dl]:gap-x-4 md:[&_dl]:grid-cols-[7.5em_minmax(0,1fr)]">
        {aside}
      </div>
    </div>
  );
}

/**
 * 基本情報の区画。
 * 項目の下に、IDと表示中の画面のURLのコピーを置く。
 */
export function BasicInfoSection({
  title,
  id,
  copyIdLabel,
  fields,
}: Readonly<{
  title: string;
  id: string;
  copyIdLabel: string;
  fields: Parameters<typeof FieldList>[0]["fields"];
}>) {
  const messages = useMessages();
  return (
    <ProfileSection title={title}>
      <Card>
        <FieldList fields={fields} />
        <div className="flex flex-wrap gap-2">
          <CopyButton value={id} label={copyIdLabel} />
          <CopyButton
            value={`${window.location.origin}${window.location.pathname}`}
            label={messages.copy.url}
          />
        </div>
      </Card>
    </ProfileSection>
  );
}

/**
 * 関連URLの一覧。
 */
export function RelatedUrls({ urls }: Readonly<{ urls: readonly string[] }>) {
  return (
    <ul>
      {urls.map((url) => (
        <li key={url}>
          <ExternalLink href={url} />
        </li>
      ))}
    </ul>
  );
}

/**
 * 管理者の区画。
 * 非公開の管理者は、名前・ID・リンクを隠し、追加した日時だけを示す。
 */
export function AdminsSection({ admins }: Readonly<{ admins: readonly Admin[] }>) {
  const messages = useMessages();
  return (
    <ProfileSection title={messages.targets.admins}>
      <RowList>
        {admins.map((admin, index) => {
          const addedAt = formatMessage(messages.targets.addedAt, {
            addedAt: formatDateTime(admin.addedAt),
          });
          if (admin.hidden) {
            return (
              // 隠す管理者はIDを持たないため、追加日時の順で区別する。
              // oxlint-disable-next-line react/no-array-index-key
              <Row key={index} detail={addedAt}>
                {messages.targets.privateUser}
              </Row>
            );
          }
          const name = displayUserName(admin.name, messages);
          return (
            <Row
              key={admin.userId}
              mark={<TargetMark type="user" id={admin.userId} name={name} />}
              detail={addedAt}
            >
              <Link
                to="/user-profile/$userId"
                params={{ userId: admin.userId }}
                className="font-semibold hover:underline"
              >
                {name}
              </Link>
              <span className="text-xs wrap-anywhere text-muted">
                {formatMessage(messages.targets.id, { id: admin.userId })}
              </span>
            </Row>
          );
        })}
      </RowList>
    </ProfileSection>
  );
}

/**
 * 停止中であることや、利用できない操作の理由の案内。
 * 案内することがなければ、何も表示しない。
 */
export function ProfileNotices({ notices }: Readonly<{ notices: readonly string[] }>) {
  if (notices.length === 0) return null;
  return (
    <Alert status="warning">
      <Alert.Indicator />
      <Alert.Content>
        {notices.map((notice) => (
          <Alert.Title key={notice}>{notice}</Alert.Title>
        ))}
      </Alert.Content>
    </Alert>
  );
}

/**
 * 閲覧できない非公開の評価軸・パッケージの、印と匿名名。
 * 印の色は匿名名から決め、同じ対象の公開の画面の色を示さない。
 */
export function AnonymousTarget({
  type,
  name,
}: Readonly<{ type: "criterion" | "package"; name: string }>) {
  return (
    <span className="inline-flex max-w-full items-center gap-2.25">
      <TargetMark type={type} id={name} name={name} size="sm" />
      {name}
    </span>
  );
}
