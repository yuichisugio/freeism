import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import type { PointsStatus } from "../../domain/users/points-user";
import { oauthConsent, user } from "../db/schema/auth";
import { getAuth } from "./auth";
import type { VerifiedAccessToken } from "./oauth-access-token";

/**
 * Cookieセッションで確かめた本人。
 * `sessionToken`は要求のCookieが指すセッションのトークンで、退会でこのアカウントのCookieを消すときに使う。
 */
export interface CookieSessionUser {
  authMethod: "COOKIE";
  id: string;
  pointsStatus: PointsStatus;
  sessionToken: string;
}

/**
 * DPoPのAccess Tokenで確かめた本人。
 * `scopes`は、Tokenのscopeのうち、本人がそのクライアントへの同意に今も含めるものとする。
 */
export interface OAuthSessionUser {
  authMethod: "OAUTH";
  id: string;
  pointsStatus: PointsStatus;
  clientId: string;
  scopes: readonly string[];
}

/**
 * 要求の本人認証で確かめた本人。
 * Cookieセッションか、DPoPのAccess TokenによるOAuth認証のどちらか1つで確かめる。
 */
export type SessionUser = CookieSessionUser | OAuthSessionUser;

/**
 * Access Tokenの本人の、今の利用状態と、そのクライアントへの同意のscope。
 * 同意がなければ`consentScopes`を`null`とする。
 */
export interface AccessTokenOwner {
  pointsStatus: PointsStatus;
  banned: boolean;
  consentScopes: readonly string[] | null;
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
export async function findSessionUser(
  env: Env,
  headers: Headers,
): Promise<CookieSessionUser | null> {
  const session = await getAuth(env).api.getSession({ headers, query: { disableRefresh: true } });
  if (session === null) return null;
  const row = await drizzle(env.DB)
    .select({ pointsStatus: user.pointsStatus })
    .from(user)
    .where(eq(user.id, session.user.id))
    .get();
  // 有効なセッションの本人のUser行は削除しないため、必ず存在する。
  return {
    authMethod: "COOKIE",
    id: session.user.id,
    pointsStatus: row!.pointsStatus,
    sessionToken: session.session.token,
  };
}

/**
 * Access Tokenの本人の利用状態とログイン停止と、そのクライアントへの同意のscopeを、1回の読み出しで返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#access-tokenとresource-apiの検証
 */
export async function findAccessTokenOwner(
  env: Env,
  { userId, clientId }: Pick<VerifiedAccessToken, "userId" | "clientId">,
): Promise<AccessTokenOwner> {
  const row = await drizzle(env.DB)
    .select({
      pointsStatus: user.pointsStatus,
      banned: user.banned,
      consentScopes: oauthConsent.scopes,
    })
    .from(user)
    .leftJoin(
      oauthConsent,
      and(eq(oauthConsent.userId, user.id), eq(oauthConsent.clientId, clientId)),
    )
    .where(eq(user.id, userId))
    .get();
  // Tokenの`sub`の本人のUser行は削除しないため、必ず存在する。
  return {
    pointsStatus: row!.pointsStatus,
    banned: row!.banned === true,
    // SQLiteのアダプターがJSONの文字列にした配列を、スキーマのJSONの列がもう一度JSONにして保存するため、Drizzleの読み出しは文字列になる。
    consentScopes:
      row!.consentScopes === null ? null : (JSON.parse(row!.consentScopes as string) as string[]),
  };
}
