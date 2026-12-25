import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { getGlobalBroadcastChannel, type RequestContext } from "better-auth/client";
import { multiSessionClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { readLanguage } from "../i18n/language";

/**
 * Better Authへの要求に、選択中の表示言語を`Accept-Language`で付ける。
 * サーバーの`@better-auth/i18n`が、認証エラーを翻訳する。
 */
const fetchOptions = {
  onRequest: (context: RequestContext) => {
    context.headers.set("Accept-Language", readLanguage());
  },
};

/**
 * 同一originの`/api/auth`を呼ぶBetter Authのクライアント。
 * 複数のPointsアカウントの保持と切替に、標準のmultiSessionを使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 */
export const authClient = createAuthClient({ plugins: [multiSessionClient()], fetchOptions });

/**
 * 外部アプリの認可の途中のログイン画面・同意画面で、認可を進める要求だけに使うBetter Authのクライアント。
 * 標準の`oauthProviderClient`が、画面のURLの署名付きのクエリをGET以外の要求へ付ける。
 * サーバーは、そのクエリを付けたログインの後・再開・同意の確定で標準の認可の処理を続け、標準のクライアントが返った移動先へ画面を移す。
 * アカウントのメニューの切替・ログアウト・アカウントの追加は`authClient`で送り、認可を進めない。
 * 本人の設定の同意の一覧と取り消しも、標準の型の付いた呼び出しのためこのクライアントで送る。
 * 署名付きのクエリのない設定の画面では、要求へクエリを付けない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#同意と連携の開始
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#連携解除と外部失効
 * @see ../routes/login.test.tsx
 * @see ../routes/settings/oauth-consents.test.tsx
 */
export const oauthAuthClient = createAuthClient({
  plugins: [oauthProviderClient()],
  fetchOptions,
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
