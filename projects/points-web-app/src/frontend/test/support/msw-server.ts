import { setupServer } from "msw/node";

/**
 * 画面のテストで、APIへの要求をテスト用の応答へ置き換えるMSWのサーバー。
 * 各テストで`server.use()`により応答を足し、置き換えていない要求はエラーにする。
 * @see ./setup.ts
 */
export const server = setupServer();
