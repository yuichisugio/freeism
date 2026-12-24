import type { Page } from "./ports/page.ts";
import type { ReceivedReview, UserRepository } from "./ports/user-repository.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 利用者が受けた評価を、更新日時の新しい順に返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#プロフィールのapi
 */
export async function listReviews(
  { users }: { users: UserRepository },
  { userId, page }: { userId: string; page: number },
): Promise<Page<ReceivedReview>> {
  const reviews = await users.listReceivedReviews(userId, page);
  if (!reviews) throw new UseCaseError("RESOURCE_NOT_FOUND");
  return reviews;
}
