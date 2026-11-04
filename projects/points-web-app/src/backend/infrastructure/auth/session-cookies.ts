import { getAuth } from "./auth";

/**
 * Better Authが保存するセッションCookieの名前と属性。
 */
export type SessionCookie = Awaited<
  ReturnType<typeof getAuth>["$context"]
>["authCookies"]["sessionToken"];

/**
 * このブラウザで、指定したセッションのアカウントが使うCookieを返す。
 * 現在のセッションのCookieと、multiSessionがアカウントごとに保存するCookieを対象とし、同じブラウザの他のアカウントのCookieは含めない。
 * multiSessionのCookieの名前は、標準の`/multi-session/revoke`が消す名前と同じ規則で求める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 */
export async function findAccountSessionCookies(
  env: Env,
  sessionToken: string,
): Promise<SessionCookie[]> {
  const { name, attributes } = (await getAuth(env).$context).authCookies.sessionToken;
  return [
    { name, attributes },
    { name: `${name}_multi-${sessionToken.toLowerCase()}`, attributes },
  ];
}
