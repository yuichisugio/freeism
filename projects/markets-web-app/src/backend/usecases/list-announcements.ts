import type { Announcement, AnnouncementRepository } from "./ports/announcement-repository.ts";
import type { Page } from "./ports/page.ts";

/**
 * 送信済みのお知らせを、新しい順に返す。
 * 管理者であることは、呼び出し側で確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 */
export async function listAnnouncements(
  { announcements }: { announcements: AnnouncementRepository },
  { page }: { page: number },
): Promise<Page<Announcement>> {
  return announcements.list(page);
}
