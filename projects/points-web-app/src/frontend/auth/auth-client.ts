import { getGlobalBroadcastChannel } from "better-auth/client";
import { multiSessionClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { readLanguage } from "../i18n/language";

/**
 * 同一originの`/api/auth`を呼ぶBetter Authのクライアント。
 * 複数のPointsアカウントの保持と切替に、標準のmultiSessionを使う。
 * 要求には選択中の表示言語を`Accept-Language`で付け、サーバーの`@better-auth/i18n`が認証エラーを翻訳する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 */
export const authClient = createAuthClient({
  plugins: [multiSessionClient()],
  fetchOptions: {
    onRequest: (context) => {
      context.headers.set("Accept-Language", readLanguage());
    },
  },
});

/**
 * ログインに使う認証元。
 * 表示名は認証元のサービス名とし、日英で同じにする。
 */
export const LOGIN_PROVIDERS = [
  { id: "google", label: "Google" },
  { id: "github", label: "GitHub" },
] as const;

export type LoginProviderId = (typeof LOGIN_PROVIDERS)[number]["id"];

/**
 * 初回登録の後に開く画面。
 * プロフィールの設定とAccounts連携を案内する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
export const NEW_USER_CALLBACK_URL = "/settings?welcome=1";

/**
 * ほかのタブへセッションの変更を知らせる。
 * 標準はmultiSessionの切替と個別ログアウトでは知らせないため、成功した後に呼ぶ。
 * 知らせを受けたタブは、標準の処理でセッションを取り直す。
 */
export function notifySessionChange(): void {
  getGlobalBroadcastChannel().post({
    event: "session",
    data: { trigger: "getSession" },
    clientId: crypto.randomUUID(),
  });
}
