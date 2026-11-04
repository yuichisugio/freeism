import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";

import { user } from "../../infrastructure/db/schema/auth";

/**
 * D1へ直接入れる、利用者の表示名・説明と公開設定。
 */
export interface ProfileRowSettings {
  name?: string;
  description?: string;
  isProfilePublic?: boolean;
  isBasicInfoPublic?: boolean;
  isPointListPublic?: boolean;
  isPointPackagesPublic?: boolean;
  isConnectionsPublic?: boolean;
  isHistoryPublic?: boolean;
}

/**
 * D1へ直接入れる利用者の状態。
 */
export interface UserRowState extends ProfileRowSettings {
  id?: string;
  role?: "user" | "appAdmin";
  banned?: boolean;
  pointsStatus?: "ACTIVE" | "CLOSED";
  createdAt?: Date;
}

/**
 * ログインせずに、指定した状態の利用者をD1へ入れ、そのIDを返す。
 * 全体管理者の人数や状態の組み合わせを、ログインの手順を繰り返さずに用意するために使う。
 * 指定しない項目は、初回登録と同じ初期値にする。
 */
export async function insertUser({
  id = nanoid(),
  role = "user",
  banned = false,
  pointsStatus = "ACTIVE",
  ...rest
}: UserRowState = {}): Promise<string> {
  await drizzle(env.DB)
    .insert(user)
    .values({
      id,
      name: "仮ユーザー",
      email: `${id}@users.points.invalid`,
      role,
      banned,
      pointsStatus,
      ...rest,
    });
  return id;
}

/**
 * プロフィール全体と基本情報を公開した利用者をD1へ入れ、そのIDを返す。
 * 公開の取得と検索の対象になる利用者を用意するために使う。
 */
export function insertPublicUser(state: UserRowState = {}): Promise<string> {
  return insertUser({ isProfilePublic: true, isBasicInfoPublic: true, ...state });
}

/**
 * ログインした本人などの、表示名・説明と公開設定をD1で直接変える。
 */
export async function updateProfileRow(
  userId: string,
  settings: ProfileRowSettings,
): Promise<void> {
  await drizzle(env.DB).update(user).set(settings).where(eq(user.id, userId));
}

/**
 * 全員の`appAdmin`を外す。
 * D1はテストファイルごとに分かれるため、同じファイルの各テストを全体管理者のいない状態から始めるときに使う。
 */
export async function removeAllAppAdmins(): Promise<void> {
  await env.DB.prepare("UPDATE user SET role = 'user' WHERE role = 'appAdmin'").run();
}
