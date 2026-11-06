import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import type { AnnouncementAudience, AnnouncementContent } from "./notification";

export { announcementContentSchema } from "../../../shared/schemas/notifications";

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
