import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import type { PointsStatus } from "../../domain/users/points-user";
import { user } from "../db/schema/auth";
import { getAuth } from "./auth";

/**
 * Cookieセッションで確かめた本人。
 * `sessionToken`は要求のCookieが指すセッションのトークンで、退会でこのアカウントのCookieを消すときに使う。
 */
export interface SessionUser {
  id: string;
  pointsStatus: PointsStatus;
  sessionToken: string;
}

/**
 * 要求のCookieからBetter Authのセッションを確かめ、本人とPointsの利用状態を返す。
 * セッションがなければ`null`を返す。
 * 利用状態は`returned: false`でセッションに含まれないため、Userから読む。
 * ここでは延長しない。
 * 延長するとD1の期限だけが延び、`Set-Cookie`を返せないため、延長はCookieを返すBetter Authの経路に任せる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理操作の認証権限
 * @see ./session-refresh.worker.test.ts
 */
export async function findSessionUser(env: Env, headers: Headers): Promise<SessionUser | null> {
  const session = await getAuth(env).api.getSession({ headers, query: { disableRefresh: true } });
  if (session === null) return null;
  const row = await drizzle(env.DB)
    .select({ pointsStatus: user.pointsStatus })
    .from(user)
    .where(eq(user.id, session.user.id))
    .get();
  // 有効なセッションの本人のUser行は削除しないため、必ず存在する。
  return {
    id: session.user.id,
    pointsStatus: row!.pointsStatus,
    sessionToken: session.session.token,
  };
}
