import { canViewProfile, type PointsUser } from "../../domain/users/points-user";
import type {
  ProfileConnectionItem,
  ProfilePointItem,
  ProfilePointPackages,
  ProfileSectionRepository,
} from "../ports/profile-section-repository";
import type { UserRepository } from "../ports/user-repository";
import { UsecaseError } from "../usecase-error";

/**
 * プロフィールの区画。
 * 閲覧者に見せない区画は、保存した公開設定`isPublic`だけを持つ。
 */
type ProfileSection<TContent extends object> =
  | { isPublic: boolean }
  | ({ isPublic: boolean } & TContent);

/**
 * 利用者の詳細。
 * 本人には公開設定によらず全区画の内容を、他人には公開した区画の内容だけを返す。
 */
export interface UserProfileView {
  id: string;
  isPublic: boolean;
  basicInfo: ProfileSection<{ name: string; description: string }>;
  points: ProfileSection<{ items: ProfilePointItem[] }>;
  pointPackages: ProfileSection<ProfilePointPackages>;
  connections: ProfileSection<{ items: ProfileConnectionItem[] }>;
  history: { isPublic: boolean };
}

/**
 * 利用者の詳細を取り出す保存先。
 */
export interface UserProfileDependencies {
  users: UserRepository;
  profileSections: ProfileSectionRepository;
}

/**
 * 閲覧者に見せてよい範囲で、利用者の詳細を返す。
 * 存在しない・退会済みの利用者と、他人の非公開プロフィールは`RESOURCE_NOT_FOUND`とする。
 * 管理者であることだけでは、他人の非公開の情報を返さない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#利用者のプロフィール取得api
 * @see ../../http/routes/user-profile-routes.worker.test.ts
 */
export async function getUserProfile(
  { users, profileSections }: UserProfileDependencies,
  { userId, viewerId }: { userId: string; viewerId: string | null },
): Promise<UserProfileView> {
  const user = await users.findPointsUser(userId);
  if (user === null || !canViewProfile(user, viewerId)) {
    throw new UsecaseError("RESOURCE_NOT_FOUND");
  }
  return describeUserProfile(profileSections, user, viewerId);
}

/**
 * 取得できると確かめた利用者の詳細を、閲覧者に見せてよい区画の内容とともに組み立てる。
 * 見せない区画は内容を読まず、隠した項目の値や件数を含めない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#利用者のプロフィール取得api
 */
export async function describeUserProfile(
  profileSections: ProfileSectionRepository,
  user: PointsUser,
  viewerId: string | null,
): Promise<UserProfileView> {
  const scope = { userId: user.id, viewerId };
  const isOwner = user.id === viewerId;
  const sectionOf = async <TContent extends object>(
    isPublic: boolean,
    readContent: () => TContent | Promise<TContent>,
  ): Promise<ProfileSection<TContent>> =>
    isOwner || isPublic ? { isPublic, ...(await readContent()) } : { isPublic };

  const [basicInfo, points, pointPackages, connections] = await Promise.all([
    sectionOf(user.isBasicInfoPublic, () => ({ name: user.name, description: user.description })),
    sectionOf(user.isPointListPublic, async () => ({
      items: await profileSections.listPoints(scope),
    })),
    sectionOf(user.isPointPackagesPublic, () => profileSections.findPointPackages(scope)),
    sectionOf(user.isConnectionsPublic, async () => ({
      items: await profileSections.listConnections(scope),
    })),
  ]);
  return {
    id: user.id,
    isPublic: user.isProfilePublic,
    basicInfo,
    points,
    pointPackages,
    connections,
    history: { isPublic: user.isHistoryPublic },
  };
}
