import { Chip } from "@heroui/react";
import { Fragment } from "react";

import type { MyNotification, NotificationTarget } from "../../shared/contracts/notifications";
import type { Language } from "../i18n/language";
import { formatMessage, type Messages, useMessages } from "../i18n/messages";
import { ExternalLink } from "./target-display";

/**
 * 通知の一覧と詳細で共通に使う表示。
 * 自動通知の文言は保存せず、選択中の言語で表示するときに組み立てる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 * @see ../routes/notifications/notifications.test.tsx
 */

// --------------------------------------------------

/**
 * 言語ごとの値から、選択中の言語の値を選ぶ。
 * 選択中の言語の値がなければ、もう一方の言語の値とする。
 */
export function pickLanguage<TValue>(
  values: Partial<Record<Language, TValue>>,
  language: Language,
): TValue | undefined {
  return values[language] ?? values[language === "ja" ? "en" : "ja"];
}

/**
 * 通知の対象の名前を返す。
 * アプリ全体は「アプリ全体」、送信時に閲覧できなかった対象は種類ごとの匿名の文言とする。
 */
export function notificationTargetName(target: NotificationTarget, messages: Messages): string {
  if (target.type === "APP") return messages.notifications.app;
  return target.name ?? messages.notifications.hiddenTargets[target.type];
}

/**
 * 通知のタイトルを返す。
 * お知らせは選択中の言語のタイトル、自動通知は種類と内容から組み立てた文言とする。
 */
export function notificationTitle(
  notification: MyNotification,
  messages: Messages,
  language: Language,
): string {
  const target =
    notification.targets[0] === undefined
      ? messages.notifications.app
      : notificationTargetName(notification.targets[0], messages);
  switch (notification.notificationType) {
    case "ANNOUNCEMENT":
      return pickLanguage(notification.title ?? {}, language) ?? "";
    case "POINT_RESULT":
      return formatMessage(messages.notifications.pointResultTitle, {
        operation: messages.notifications.operations[notification.detail.operation],
      });
    case "ADMIN_ROLE_CHANGE":
      return formatMessage(messages.notifications.adminRoleTitles[notification.detail.change], {
        target,
      });
    case "TARGET_STATUS_CHANGE":
      return formatMessage(messages.notifications.targetStatusTitles[notification.detail.status], {
        target,
      });
  }
}

/**
 * 通知の送信元（対象の種類と名前）の表示。
 * 複数の対象は、表示言語の区切りで1行に並べる。
 */
export function notificationSourceText(
  targets: readonly NotificationTarget[],
  messages: Messages,
): string {
  return targets
    .map((target) =>
      target.type === "APP"
        ? messages.notifications.app
        : formatMessage(messages.common.labeledValue, {
            label: messages.notifications.targetTypes[target.type],
            value: notificationTargetName(target, messages),
          }),
    )
    .join(messages.common.listSeparator);
}

/**
 * 通知の既読状態のバッジ。
 */
export function ReadStateChip({ readAt }: Readonly<{ readAt: string | null }>) {
  const messages = useMessages();
  return readAt === null ? (
    <Chip size="sm" color="accent">
      {messages.notifications.unread}
    </Chip>
  ) : (
    <Chip size="sm">{messages.notifications.read}</Chip>
  );
}

// --------------------------------------------------

/**
 * 本文の中のHTTPSのURL。
 * URLに使える半角の文字だけを続け、日本語の文がURLの直後に続いても文をURLに含めない。
 */
const HTTPS_URL_PATTERN = /https:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]+/g;

/**
 * URLの末尾に続いた、文の約物。
 */
const TRAILING_PUNCTUATION_PATTERN = /[.,;:!?'"]$/;

/**
 * 本文から切り出したURLの候補から、文の約物を末尾から外したURLを返す。
 * 「.」「,」などの約物と、URLの中に対応する「(」のない「)」は、URLの後に続く文の一部として外す。
 */
function trimUrl(candidate: string): string {
  let url = candidate;
  while (
    TRAILING_PUNCTUATION_PATTERN.test(url) ||
    (url.endsWith(")") && countOf(url, ")") > countOf(url, "("))
  ) {
    url = url.slice(0, -1);
  }
  return url;
}

/**
 * 文字列の中の、指定した1文字の数を返す。
 */
function countOf(text: string, character: string): number {
  return text.split(character).length - 1;
}

/**
 * 管理者が書いたお知らせの本文。
 * 改行を保つ通常の文章とし、HTTPSのURLだけをリンクにする。
 * HTMLとしては解釈しない。
 */
export function AnnouncementBody({ text }: Readonly<{ text: string }>) {
  const parts: { text: string; isUrl: boolean }[] = [];
  let position = 0;
  for (const match of text.matchAll(HTTPS_URL_PATTERN)) {
    const url = trimUrl(match[0]);
    parts.push({ text: text.slice(position, match.index), isUrl: false });
    parts.push({ text: url, isUrl: true });
    position = match.index + url.length;
  }
  parts.push({ text: text.slice(position), isUrl: false });
  return (
    <p className="whitespace-pre-wrap break-words">
      {parts.map((part, index) => (
        // 本文の中の位置で区別する。
        // oxlint-disable-next-line react/no-array-index-key
        <Fragment key={index}>
          {part.isUrl ? <ExternalLink href={part.text} /> : part.text}
        </Fragment>
      ))}
    </p>
  );
}
