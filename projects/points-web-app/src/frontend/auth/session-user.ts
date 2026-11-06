import { useState } from "react";

import { APP_ADMIN_ROLE } from "../../shared/contracts/auth";
import { authClient } from "./auth-client";

/**
 * ログイン中の本人。
 * `role`は、Better AuthのAdminプラグインがセッションの本人へ加えるロールとする。
 */
export interface SessionUser {
  id: string;
  name: string;
  role?: string | null;
}

/**
 * 本人がアプリ全体管理者（`appAdmin`）か。
 * 全体管理者向けの画面と導線を出し分けるだけに使い、権限はサーバーが要求ごとに確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
export function isAppAdmin(user: SessionUser): boolean {
  return user.role === APP_ADMIN_ROLE;
}

/**
 * ログイン中の本人を返す。
 * 未ログインなら`null`とし、最初にログインの有無が確定するまでは`undefined`とする。
 * 確定した後の取り直しの間と、取得の一時的な失敗（通信の失敗・5xx・429）の間は、最後に確定した結果を返す。
 * Better Authは取り直しの間を読み込み中とするため、確定した結果を保って表示をちらつかせず、ほかのタブの切替と取り違えない。
 * ほかのタブからの知らせとタブへ戻ったときに、Better Authの標準の処理がセッションを取り直す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 * @see ../components/app-shell.test.tsx
 */
export function useSessionUser(): SessionUser | null | undefined {
  const session = authClient.useSession();
  const [lastKnown, setLastKnown] = useState<SessionUser | null | undefined>(undefined);
  // 取り直しの途中と、401以外の失敗では、ログインの有無を決めない。
  const isUnsettled = session.isPending || (session.error !== null && session.error.status !== 401);
  const known = session.data ? session.data.user : isUnsettled ? lastKnown : null;
  // 描画中に状態を合わせる、Reactの標準の書き方とする。
  if (known !== lastKnown) setLastKnown(known);
  return known;
}
