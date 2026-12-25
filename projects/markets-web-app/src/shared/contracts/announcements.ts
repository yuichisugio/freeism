import * as v from "valibot";

import { announcementContentSchema } from "../schemas/announcement.ts";
import { announcementContentResponseSchema } from "./notifications.ts";
import { timestampSchema } from "./values.ts";

/**
 * 管理者のお知らせの確認・送信と、送信済みの一覧。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 */

/** 確認と送信で、同じ内容を受け取る。 */
export const announcementRequestSchema = v.object({ content: announcementContentSchema });

const recipientCountSchema = v.pipe(
  v.number(),
  v.integer(),
  v.description("Number of users who receive the announcement, except closed accounts."),
);

/** 送信済みのお知らせの1件。 */
export const announcementSchema = v.object({
  announcementId: v.string(),
  content: announcementContentResponseSchema,
  senderUserId: v.string(),
  createdAt: timestampSchema,
});

export type Announcement = v.InferOutput<typeof announcementSchema>;

export const announcementPreviewSchema = v.object({ recipientCount: recipientCountSchema });

export type AnnouncementPreview = v.InferOutput<typeof announcementPreviewSchema>;

export const sentAnnouncementSchema = v.object({
  announcementId: v.string(),
  recipientCount: recipientCountSchema,
  createdAt: timestampSchema,
});

export type SentAnnouncement = v.InferOutput<typeof sentAnnouncementSchema>;
