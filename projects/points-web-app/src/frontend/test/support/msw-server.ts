import { setupServer } from "msw/node";

import { authSessionHandlers, type TestUser } from "./auth-session";

/**
 * 画面のテストで、APIへの要求をテスト用の応答へ置き換えるMSWのサーバー。
 * 既定は未ログインのセッションとし、各テストで`server.use()`により応答を足す。
 * 置き換えていない要求はエラーにする。
 * @see ./setup.ts
 */
export const server = setupServer(...authSessionHandlers(null));

/**
 * Better Authのセッションの取得を、指定した本人のログイン中の応答に置き換える。
 * `deviceAccounts`は、このブラウザでログイン中のアカウントの一覧とし、省くと本人だけとする。
 */
export function mockSignedIn(user: TestUser, deviceAccounts?: TestUser[]): void {
  server.use(...authSessionHandlers(user, deviceAccounts));
}
