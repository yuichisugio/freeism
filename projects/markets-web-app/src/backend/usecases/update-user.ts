import { getUser } from "./get-user.ts";
import type { ProfileContent, UserRepository } from "./ports/user-repository.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 本人が、公開プロフィールの送った項目だけを上書きし、保存後のプロフィールを返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#プロフィールのapi
 */
export async function updateUser(
  dependencies: { users: UserRepository },
  {
    viewerUserId,
    userId,
    changes,
  }: { viewerUserId: string; userId: string; changes: Partial<ProfileContent> },
) {
  if (viewerUserId !== userId) throw new UseCaseError("PERMISSION_DENIED");
  // 本人の確認の後に退会が確定していれば、上書きされない。
  const isUpdated = await dependencies.users.updateProfile(userId, changes);
  if (!isUpdated) throw new UseCaseError("ACCOUNT_CLOSED");
  return getUser(dependencies, userId);
}
