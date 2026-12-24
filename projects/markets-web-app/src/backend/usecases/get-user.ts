import { calculateAverageRating } from "../domain/average-rating.ts";
import type { UserRepository } from "./ports/user-repository.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 利用者の公開プロフィールを返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#プロフィールのapi
 */
export async function getUser({ users }: { users: UserRepository }, userId: string) {
  const record = await users.findProfile(userId);
  if (!record) throw new UseCaseError("RESOURCE_NOT_FOUND");
  return {
    userId,
    name: record.name,
    averageRating: calculateAverageRating(record),
    reviewCount: record.reviewCount,
    blackCount: record.blackCount,
    verifiedAccounts: record.verifiedAccounts,
    externalAccounts: record.externalAccounts,
  };
}
