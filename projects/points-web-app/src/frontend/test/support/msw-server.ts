import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

import { authSessionHandlers, type TestUser } from "./auth-session";

/**
 * ヘッダーの通知の入口が取得する、本人の通知の一覧の既定の応答。
 * ログイン中の全画面で取得するため、通知のない本人として既定で返す。
 */
const emptyNotificationsHandler = http.all("/api/v1/me/notifications", () =>
  HttpResponse.json({
    data: [],
    meta: {
      requestId: "req_1",
      page: 1,
      pageSize: 20,
      hasPrevious: false,
      hasNext: false,
      unreadCount: 0,
    },
  }),
);

/**
 * 画面のテストで、APIへの要求をテスト用の応答へ置き換えるMSWのサーバー。
 * 既定は未ログインのセッションと通知のない本人とし、各テストで`server.use()`により応答を足す。
 * 置き換えていない要求はエラーにする。
 * @see ./setup.ts
 */
export const server = setupServer(...authSessionHandlers(null), emptyNotificationsHandler);

/**
 * Better Authのセッションの取得を、指定した本人のログイン中の応答に置き換える。
 * `deviceAccounts`は、このブラウザでログイン中のアカウントの一覧とし、省くと本人だけとする。
 */
export function mockSignedIn(user: TestUser, deviceAccounts?: TestUser[]): void {
  server.use(...authSessionHandlers(user, deviceAccounts));
}
