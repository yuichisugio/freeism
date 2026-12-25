import { nanoid } from "nanoid";

import { executeIdempotently } from "./idempotency.ts";
import type { AnnouncementRepository } from "./ports/announcement-repository.ts";
import type { IdempotencyResultRepository } from "./ports/idempotency-result-repository.ts";
import type { AnnouncementContent } from "./ports/notification-repository.ts";

/**
 * お知らせを、確定時点の利用中の全員へ送る。
 * 返す人数は確定の直前に数えた値のため、その間に登録か退会があれば、送った人数とわずかに異なりうる。
 * 管理者であることは、呼び出し側で確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 */
export async function sendAnnouncement(
  dependencies: {
    announcements: AnnouncementRepository;
    idempotencyResults: IdempotencyResultRepository;
  },
  {
    userId,
    idempotencyKey,
    content,
  }: { userId: string; idempotencyKey: string; content: AnnouncementContent },
) {
  const { announcements } = dependencies;
  const request = {
    actorUserId: userId,
    operation: "ANNOUNCEMENT_SEND" as const,
    idempotencyKey,
    payload: content,
  };
  return executeIdempotently(dependencies, request, async () => {
    const recipientCount = await announcements.countRecipients();
    const announcement = { id: nanoid(), content, senderUserId: userId, createdAt: new Date() };
    return {
      responseStatus: 201,
      data: {
        announcementId: announcement.id,
        recipientCount,
        createdAt: announcement.createdAt.toISOString(),
      },
      commit: (record) => announcements.send(announcement, record),
    };
  });
}
