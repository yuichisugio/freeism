import * as v from "valibot";

import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import type { AnnouncementAudience, AnnouncementContent } from "./notification";

/**
 * お知らせと通知の対象。
 * 管理者が送れる対象とし、OAuthクライアントのIDはClient IDとする。
 */
export type AnnouncementTarget =
  | { type: "APP" }
  | { type: "EVALUATION_CRITERION"; id: string }
  | { type: "POINT_PACKAGE"; id: string }
  | { type: "OAUTH_CLIENT"; id: string };

/**
 * 送信者が確認したお知らせの内容。
 * `targetName`は送信者が閲覧できる対象名とし、アプリ全体では`null`とする。
 * `recipientCount`は、重複・退会済み・本人未確定を除いた人数とする。
 */
export interface AnnouncementConfirmation {
  target: AnnouncementTarget;
  audience: AnnouncementAudience;
  targetName: string | null;
  recipientCount: number;
  content: AnnouncementContent;
}

// --------------------------------------------------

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
  title: v.pipe(v.string(), v.transform(normalizeText), v.nonEmpty(), v.maxCodePoints(100)),
  body: v.pipe(v.string(), v.transform(normalizeText), v.nonEmpty(), v.maxCodePoints(5_000)),
});

/**
 * お知らせの言語ごとのタイトルと本文。
 * 言語は`ja`・`en`とし、1言語以上で、各言語のタイトルと本文の両方を求める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 * @see ./announcement.test.ts
 */
export const announcementContentSchema = v.pipe(
  v.object({ ja: v.optional(languageContentSchema), en: v.optional(languageContentSchema) }),
  v.check((content) => content.ja !== undefined || content.en !== undefined),
);

/**
 * 確認内容の検証値を求める。
 * 対象・送信範囲・対象名・人数・正規化した本文のどれかが変われば、違う値になる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1announcementspreview
 * @see ./announcement.test.ts
 */
export function announcementValidationHashOf(
  confirmation: AnnouncementConfirmation,
): Promise<string> {
  return hashCanonicalJson(confirmation);
}
