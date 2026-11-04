import { getGlobalBroadcastChannel } from "better-auth/client";
import { multiSessionClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/**
 * 同一originの`/api/auth`を呼ぶBetter Authのクライアント。
 * 複数のPointsアカウントの保持と切替に、標準のmultiSessionを使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 */
export const authClient = createAuthClient({ plugins: [multiSessionClient()] });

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
