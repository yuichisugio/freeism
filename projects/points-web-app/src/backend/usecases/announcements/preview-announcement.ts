import {
  type AnnouncementDependencies,
  type AnnouncementRequest,
  planAnnouncement,
} from "./plan-announcement";

/**
 * お知らせの送信内容を確かめ、対象名・受信者の人数と、送信で送り返す`validationHash`を返す。
 * 何も保存しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1announcementspreview
 * @see ../../http/routes/announcement-routes.worker.test.ts
 */
export async function previewAnnouncement(
  dependencies: AnnouncementDependencies,
  { request, actorId, now }: { request: AnnouncementRequest; actorId: string; now: number },
): Promise<{ targetName: string | null; recipientCount: number; validationHash: string }> {
  const { confirmation, validationHash } = await planAnnouncement(dependencies, {
    request,
    actorId,
    at: now,
  });
  return {
    targetName: confirmation.targetName,
    recipientCount: confirmation.recipientCount,
    validationHash,
  };
}
