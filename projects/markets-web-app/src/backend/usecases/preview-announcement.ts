import type { AnnouncementRepository } from "./ports/announcement-repository.ts";

/**
 * お知らせを送る前に、送信先の人数を返す。
 * 管理者であることと、内容の検証は、呼び出し側で確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 */
export async function previewAnnouncement({
  announcements,
}: {
  announcements: AnnouncementRepository;
}) {
  return { recipientCount: await announcements.countRecipients() };
}
