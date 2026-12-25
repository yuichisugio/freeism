import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { useUnsavedChangesState } from "../components/unsaved-changes";
import { authClient, notifySessionChange } from "./auth-client";
import { useSessionUser } from "./session-user";

/**
 * このブラウザでログイン中のPointsアカウント。
 */
export interface DeviceAccount {
  sessionToken: string;
  userId: string;
  name: string;
}

/**
 * 表示名の比較に使う照合順序。
 * 表示言語によらず同じ順に並べるため、ロケールを固定する。
 */
const NAME_COLLATOR = new Intl.Collator("ja-JP");

/**
 * ログイン中のアカウントの一覧の取得。
 * 期限切れ・失効したログインは、標準の`listDeviceSessions`が一覧から除く。
 * 名前順、同じ名前はユーザーID順に並べる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 */
export const deviceAccountsQueryOptions = queryOptions({
  queryKey: ["auth", "device-accounts"] as const,
  queryFn: async (): Promise<DeviceAccount[]> => {
    const sessions = await authClient.multiSession.listDeviceSessions({
      fetchOptions: { throw: true },
    });
    return sessions
      .map(({ session, user }) => ({
        sessionToken: session.token,
        userId: user.id,
        name: user.name,
      }))
      .toSorted(
        (a, b) =>
          NAME_COLLATOR.compare(a.name, b.name) ||
          (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0),
      );
  },
});

// --------------------------------------------------

/**
 * 画面全体を読み込み直して、指定した画面を表示する。
 * 未保存の入力の破棄は本人を変える前に確かめるため、`useBlocker`の確認を省く。
 * 読み込み直しの遷移はブラウザ標準の離脱確認も出さない。
 */
export function reloadDocument(
  router: ReturnType<typeof useRouter>,
  to: "/" | "/account/select",
): Promise<void> {
  return router.navigate({ to, reloadDocument: true, replace: true, ignoreBlocker: true });
}

/**
 * 切替・ログアウトの結果の案内。
 * `expired`は切替先のログインの期限切れ・失効、`failed`は通信の失敗などで操作できなかったことを表す。
 */
export type AccountActionNotice = "expired" | "failed" | null;

/**
 * アカウントの切替とログアウトの操作。
 * 本人を変える前に、未保存の入力の破棄を確認する。
 * 切替先のログインが期限切れ・失効していた場合は、一覧から外して`notice`の`expired`で再ログインを案内し、現在のアカウントを維持する。
 * 通信の失敗などで操作できなかった場合は、画面を変えずに`notice`の`failed`で案内する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 * @see ../components/account-menu.test.tsx
 */
export function useAccountActions() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { confirmDiscard } = useUnsavedChangesState();
  const [notice, setNotice] = useState<AccountActionNotice>(null);

  /**
   * 選んだアカウントへ切り替え、ほかのタブへ知らせてから、切替先のホームを読み込み直す。
   */
  async function switchAccount(account: DeviceAccount): Promise<void> {
    if (!(await confirmDiscard())) return;
    const { error } = await authClient.multiSession.setActive({
      sessionToken: account.sessionToken,
    });
    if (error?.status === 401) {
      queryClient.setQueryData(deviceAccountsQueryOptions.queryKey, (accounts) =>
        accounts?.filter(({ sessionToken }) => sessionToken !== account.sessionToken),
      );
      setNotice("expired");
      return;
    }
    if (error) {
      setNotice("failed");
      return;
    }
    notifySessionChange();
    await reloadDocument(router, "/");
  }

  /**
   * 選んだアカウントだけをログアウトする。
   * 現在のアカウントなら、ほかのタブへ知らせ、残ったアカウントの選択画面か、残らなければ公開のホームを読み込み直す。
   * ほかのアカウントなら、画面を変えずに一覧を取り直す。
   */
  async function signOutAccount(account: DeviceAccount, currentUserId: string): Promise<void> {
    const isCurrent = account.userId === currentUserId;
    if (isCurrent && !(await confirmDiscard())) return;
    const { error } = await authClient.multiSession.revoke({ sessionToken: account.sessionToken });
    if (error) {
      setNotice("failed");
      return;
    }
    if (!isCurrent) {
      await queryClient.invalidateQueries({ queryKey: deviceAccountsQueryOptions.queryKey });
      return;
    }
    notifySessionChange();
    const accounts = queryClient.getQueryData(deviceAccountsQueryOptions.queryKey) ?? [];
    const remains = accounts.some(({ sessionToken }) => sessionToken !== account.sessionToken);
    await reloadDocument(router, remains ? "/account/select" : "/");
  }

  /**
   * このブラウザの全アカウントをログアウトし、公開のホームを読み込み直す。
   * ほかのタブへの知らせは、標準の`signOut`が成功したときに送る。
   */
  async function signOutAll(): Promise<void> {
    if (!(await confirmDiscard())) return;
    const { error } = await authClient.signOut();
    if (error) {
      setNotice("failed");
      return;
    }
    await reloadDocument(router, "/");
  }

  return {
    switchAccount,
    signOutAccount,
    signOutAll,
    notice,
    dismissNotice: () => setNotice(null),
  };
}

// --------------------------------------------------

/**
 * ほかのタブの切替・ログアウトで本人が変わったら、未確定の内容を反映せず、画面全体を読み込み直してホームを表示する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 */
export function useReloadOnUserChange(): void {
  const router = useRouter();
  const sessionUser = useSessionUser();
  const currentUserId = sessionUser === undefined ? undefined : (sessionUser?.id ?? null);
  const displayedUserId = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (currentUserId === undefined) return;
    if (displayedUserId.current === undefined) {
      displayedUserId.current = currentUserId;
      return;
    }
    if (displayedUserId.current !== currentUserId) void reloadDocument(router, "/");
  }, [currentUserId, router]);
}
