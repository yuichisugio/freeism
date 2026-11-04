import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import { user } from "../db/schema/auth";
import { getAuth } from "./auth";

/**
 * Cookieセッションで確かめた本人。
 */
export interface SessionUser {
  id: string;
  pointsStatus: "ACTIVE" | "CLOSED";
}

/**
 * 要求のCookieからBetter Authのセッションを確かめ、本人とPointsの利用状態を返す。
 * セッションがなければ`null`を返す。
 * 利用状態は`returned: false`でセッションに含まれないため、Userから読む。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理操作の認証権限
 */
export async function findSessionUser(env: Env, headers: Headers): Promise<SessionUser | null> {
  const session = await getAuth(env).api.getSession({ headers });
  if (session === null) return null;
  const row = await drizzle(env.DB)
    .select({ pointsStatus: user.pointsStatus })
    .from(user)
    .where(eq(user.id, session.user.id))
    .get();
  // 有効なセッションの本人のUser行は削除しないため、必ず存在する。
  return { id: session.user.id, pointsStatus: row!.pointsStatus };
}
