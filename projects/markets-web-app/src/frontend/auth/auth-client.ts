import { adminClient, inferAdditionalFields, multiSessionClient } from "better-auth/client/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { createAuthClient } from "better-auth/react";

import { APP_ADMIN_ROLE, USER_ROLE } from "../../shared/contracts/auth.ts";
import { ConnectionError, parseRetryAfter } from "../api/api-client.ts";
import { readLanguage } from "../i18n/language.ts";

/** ロールの名前を型に出すための定義。権限は、サーバーが判定する。 */
const accessControl = createAccessControl({});

/**
 * Better Authのクライアント。
 * エラーの文を選択中の言語で受け取るため、すべての要求に`Accept-Language`を付ける。
 * 標準の失敗はヘッダーを持たないため、回数制限の失敗は、待ち時間を持つ`AuthError`に置き換える。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
export const authClient = createAuthClient({
  plugins: [
    multiSessionClient(),
    adminClient({
      ac: accessControl,
      roles: {
        [APP_ADMIN_ROLE]: accessControl.newRole({}),
        [USER_ROLE]: accessControl.newRole({}),
      },
    }),
    inferAdditionalFields({
      user: {
        profileStatus: { type: ["ACTIVE", "CLOSED"], input: false },
        externalAccounts: { type: "string", input: false },
      },
    }),
  ],
  fetchOptions: {
    onRequest: ({ headers }) => {
      headers.set("Accept-Language", readLanguage());
    },
    onError: ({ response, error: { status, code, message } }) => {
      if (status !== 429) return;
      const retryAfterSeconds = parseRetryAfter(response.headers.get("Retry-After"));
      throw new AuthError({ status, code, message, retryAfterSeconds });
    },
  },
});

interface AuthFailure {
  status: number;
  code?: string | undefined;
  message?: string | undefined;
  retryAfterSeconds?: number | null;
}

/** Better Authが返した失敗。 */
export class AuthError extends Error {
  override name = "AuthError";
  readonly status: number;
  readonly code: string | undefined;
  readonly retryAfterSeconds: number | null;

  constructor({ status, code, message, retryAfterSeconds = null }: AuthFailure) {
    super(message ?? "");
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * Better Authのクライアントの呼び出しを待ち、成功の値を返す。
 * @example await callAuth(authClient.multiSession.listDeviceSessions())
 * @throws {AuthError} 失敗の応答を受け取った場合
 * @throws {ConnectionError} 応答を受け取れなかった場合
 */
export async function callAuth<Data>(
  call: Promise<{
    data: Data | null;
    error: AuthFailure | null;
  }>,
): Promise<Data> {
  const { data, error } = await call.catch((cause: unknown) => {
    if (cause instanceof AuthError) throw cause;
    throw new ConnectionError("Better Auth did not respond", { cause });
  });
  if (error) throw new AuthError(error);
  return data as Data;
}
