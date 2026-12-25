import { queryOptions, useQuery } from "@tanstack/react-query";

import { AuthError, authClient, callAuth } from "./auth-client.ts";

/** このブラウザでログイン中のアカウント。 */
export interface Account {
  userId: string;
  name: string;
  sessionToken: string;
  isCurrent: boolean;
  /** 切替に使うログインとして、Better Authの一覧に残っているか。 */
  isSwitchable: boolean;
}

const nameCollator = new Intl.Collator("ja-JP");

/**
 * このブラウザでログイン中のアカウントを、名前順、同じ名前ならユーザーID順に並べる。
 * 現在のアカウントが一覧になければ、現在のセッションの情報で加える。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のmarketsアカウントの切り替え
 */
export const accountsQuery = queryOptions({
  queryKey: ["auth", "accounts"],
  queryFn: async (): Promise<Account[]> => {
    const [listed, current] = await Promise.all([
      callAuth(authClient.multiSession.listDeviceSessions()),
      callAuth(authClient.getSession()),
    ]);
    const isCurrentListed = listed.some(({ user }) => user.id === current?.user.id);
    return [...listed, ...(current && !isCurrentListed ? [current] : [])]
      .map(({ session, user }) => ({
        userId: user.id,
        name: user.name,
        sessionToken: session.token,
        isCurrent: user.id === current?.user.id,
        isSwitchable: user.id !== current?.user.id || isCurrentListed,
      }))
      .sort((a, b) => nameCollator.compare(a.name, b.name) || (a.userId < b.userId ? -1 : 1));
  },
  // ほかのタブや期限切れで変わるため、メニューか選択画面を開くたびに取り直す。
  staleTime: 0,
});

export function useAccounts() {
  return useQuery(accountsQuery);
}

/** 期限切れか失効で、ログインが使えなくなっていたかを判定する。 */
export function isExpiredLogin(error: Error): boolean {
  return error instanceof AuthError && error.status === 401;
}
