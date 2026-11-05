import type {
  AnnouncementAudience,
  AnnouncementContent,
} from "../../domain/notifications/notification";
import { toRfc3339 } from "../../domain/time/rfc3339";
import {
  type AnnouncementDependencies,
  type AnnouncementTargetRequest,
  findManagedAnnouncementTarget,
} from "./plan-announcement";

/**
 * 送信済みのお知らせの一覧の1件の表示。
 */
export interface AnnouncementView {
  announcementId: string;
  audience: AnnouncementAudience;
  content: AnnouncementContent;
  senderUserId: string;
  recipientCount: number;
  createdAt: string;
}

/**
 * 1ページのお知らせの件数。
 */
const PAGE_SIZE = 20;

/**
 * 操作者が管理する対象の送信済みのお知らせを、新しい順に20件ずつ返す。
 * 対象の管理権限は、確認・送信と同じく確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1announcements
 * @see ../../http/routes/announcement-routes.worker.test.ts
 */
export async function listAnnouncements(
  dependencies: AnnouncementDependencies,
  {
    targetType,
    targetId,
    actorId,
    page,
  }: AnnouncementTargetRequest & { actorId: string; page: number },
): Promise<{ items: AnnouncementView[]; page: number; pageSize: number; hasNext: boolean }> {
  const { target } = await findManagedAnnouncementTarget(dependencies, {
    targetType,
    targetId,
    actorId,
  });
  const { items, hasNext } = await dependencies.announcements.list(target, {
    page,
    pageSize: PAGE_SIZE,
  });
  return {
    items: items.map((announcement) => ({
      announcementId: announcement.id,
      audience: announcement.audience,
      content: announcement.content,
      senderUserId: announcement.senderUserId,
      recipientCount: announcement.recipientCount,
      createdAt: toRfc3339(announcement.createdAt),
    })),
    page,
    pageSize: PAGE_SIZE,
    hasNext,
  };
}
