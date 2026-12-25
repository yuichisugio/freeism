import * as v from "valibot";

/**
 * 通知の一覧の絞り込みと、管理者のお知らせの入力の形と制約。
 * サーバーの検証と画面のフォームで共通に使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通知
 */

// --------------------------------------------------

/**
 * 通知の種類。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1menotifications
 */
export const NOTIFICATION_TYPES = [
  "ANNOUNCEMENT",
  "POINT_RESULT",
  "ADMIN_ROLE_CHANGE",
  "TARGET_STATUS_CHANGE",
] as const;

/**
 * 通知の一覧の既読状態の絞り込み。
 * 先頭の`ALL`を既定とする。
 */
export const NOTIFICATION_READ_FILTERS = ["ALL", "UNREAD", "READ"] as const;

/**
 * 通知とお知らせの対象の種類。
 */
export const NOTIFICATION_TARGET_TYPES = [
  "APP",
  "EVALUATION_CRITERION",
  "POINT_PACKAGE",
  "OAUTH_CLIENT",
] as const;

/**
 * お知らせの送信範囲。
 * `CO_ADMINS`は共同管理者、`RELATED_USERS`は関係ユーザー、`BOTH`は両方とする。
 */
export const ANNOUNCEMENT_AUDIENCES = ["CO_ADMINS", "RELATED_USERS", "BOTH"] as const;

// --------------------------------------------------

/**
 * お知らせのタイトルの、1言語の文字数の上限。
 */
export const ANNOUNCEMENT_TITLE_MAX_LENGTH = 100;

/**
 * お知らせの本文の、1言語の文字数の上限。
 */
export const ANNOUNCEMENT_BODY_MAX_LENGTH = 5_000;

/**
 * 入力した文章を、NFCへ正規化し、改行のCRLFをLFにそろえる。
 */
function normalizeText(text: string): string {
  return text.normalize("NFC").replaceAll("\r\n", "\n");
}

/**
 * 1言語のタイトルと本文。
 * 正規化してから、Unicodeのコードポイント数でタイトル1〜100文字、本文1〜5,000文字を検査する。
 */
const languageContentSchema = v.object({
  title: v.pipe(
    v.string(),
    v.transform(normalizeText),
    v.nonEmpty(),
    v.maxCodePoints(ANNOUNCEMENT_TITLE_MAX_LENGTH),
  ),
  body: v.pipe(
    v.string(),
    v.transform(normalizeText),
    v.nonEmpty(),
    v.maxCodePoints(ANNOUNCEMENT_BODY_MAX_LENGTH),
  ),
});

/**
 * お知らせの言語ごとのタイトルと本文。
 * 言語は`ja`・`en`とし、1言語以上で、各言語のタイトルと本文の両方を求める。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 * @see ../../backend/domain/notifications/announcement.test.ts
 */
export const announcementContentSchema = v.pipe(
  v.object({ ja: v.optional(languageContentSchema), en: v.optional(languageContentSchema) }),
  v.check((content) => content.ja !== undefined || content.en !== undefined),
);
