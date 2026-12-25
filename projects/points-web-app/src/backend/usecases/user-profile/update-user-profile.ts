import type { PointAmountVisibilityChange } from "../../domain/points/point-account";
import { canViewProfile, type ProfileSettings } from "../../domain/users/points-user";
import { UsecaseError } from "../usecase-error";
import {
  describeUserProfile,
  type UserProfileDependencies,
  type UserProfileView,
} from "./get-user-profile";

/**
 * 本人が保存するプロフィールの設定。
 * 取得の応答と同じ入れ子の形とし、送った項目だけを上書きする。
 */
export interface UserProfilePatch {
  isPublic?: boolean;
  basicInfo?: { isPublic?: boolean; name?: string; description?: string };
  points?: { isPublic?: boolean; items?: PointAmountVisibilityChange[] };
  pointPackages?: { isPublic?: boolean };
  connections?: { isPublic?: boolean };
  history?: { isPublic?: boolean };
}

/**
 * 本人のプロフィールの設定を保存し、保存後の本人用の詳細を返す。
 * 他人の`userId`は、公開プロフィールなら`PERMISSION_DENIED`、取得できない利用者なら`RESOURCE_NOT_FOUND`とする。
 * 本人がポイントを持たない評価軸を指定した場合は`RESOURCE_NOT_FOUND`とし、ほかの項目も保存しない。
 * 保存の競合は検査せず、あとから保存した内容を確定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#本人のプロフィール設定api
 * @see ../../http/routes/user-profile-routes.worker.test.ts
 */
export async function updateUserProfile(
  { users, profileSections }: UserProfileDependencies,
  { userId, actorId, patch }: { userId: string; actorId: string; patch: UserProfilePatch },
): Promise<UserProfileView> {
  if (userId !== actorId) {
    const target = await users.findPointsUser(userId);
    throw new UsecaseError(
      target !== null && canViewProfile(target, null) ? "PERMISSION_DENIED" : "RESOURCE_NOT_FOUND",
    );
  }
  const amountVisibilities = patch.points?.items ?? [];
  if (
    amountVisibilities.length > 0 &&
    !(await profileSections.holdsPoints(
      userId,
      amountVisibilities.map((item) => item.evaluationCriterionId),
    ))
  ) {
    throw new UsecaseError("RESOURCE_NOT_FOUND");
  }
  const user = await users.updateProfileSettings(userId, {
    settings: toProfileSettings(patch),
    amountVisibilities,
    now: Date.now(),
  });
  return describeUserProfile(profileSections, user, actorId);
}

// --------------------------------------------------

/**
 * 入れ子の設定を、利用者の表示名・説明・公開設定の変更へ写す。
 * 送っていない項目は`undefined`のまま残し、上書きしない。
 * 設定復元のプロフィールの区画も、同じ写し方を使う。
 */
export function toProfileSettings(patch: UserProfilePatch): Partial<ProfileSettings> {
  return {
    name: patch.basicInfo?.name,
    description: patch.basicInfo?.description,
    isProfilePublic: patch.isPublic,
    isBasicInfoPublic: patch.basicInfo?.isPublic,
    isPointListPublic: patch.points?.isPublic,
    isPointPackagesPublic: patch.pointPackages?.isPublic,
    isConnectionsPublic: patch.connections?.isPublic,
    isHistoryPublic: patch.history?.isPublic,
  };
}
