import { useRouter } from "@tanstack/react-router";
import { createContext, type ReactNode, use, useEffect, useState } from "react";

import { APP_ADMIN_ROLE } from "../../shared/contracts/auth.ts";
import { ConnectionError } from "../api/api-client.ts";
import { authClient, AuthError } from "./auth-client.ts";
import { clearReturnPath } from "./return-path.ts";

/** ログイン中の本人。 */
export interface ViewerUser {
  userId: string;
  name: string;
  isAppAdmin: boolean;
  /** 退会済みか。退会済みの本人は、再開・切替・ログアウトと、公開の画面だけを使える。 */
  isClosed: boolean;
}

/** 画面を見ている人。ログインの状態を確かめ終わるまでは`loading`とする。 */
export type Viewer =
  | { status: "loading" }
  | { status: "failed"; error: Error; isReloading: boolean; reload: () => void }
  | { status: "guest" }
  | { status: "user"; user: ViewerUser };

const ViewerContext = createContext<Viewer>({ status: "loading" });

/**
 * ログインの状態を、画面全体へ渡す。
 * ほかのタブでの切替やログアウトで本人が変わったら、画面全体を読み込み直してホームを開く。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のmarketsアカウントの切り替え
 */
export function ViewerProvider({ children }: { children: ReactNode }) {
  const viewer = useSessionViewer();
  const router = useRouter();
  const userId = viewer.status === "user" ? viewer.user.userId : null;
  const [shownUserId, setShownUserId] = useState(userId);
  // 未ログインからのログインは、同じ画面のまま反映する。
  if (shownUserId === null && userId !== null) setShownUserId(userId);
  const isReplaced = shownUserId !== null && userId !== shownUserId;

  useEffect(() => {
    if (isReplaced) {
      // 前の人が見ていた画面を、次の人へ示さない。
      clearReturnPath();
      void router.navigate({ to: "/", reloadDocument: true, replace: true, ignoreBlocker: true });
    }
  }, [isReplaced, router]);

  return <ViewerContext value={viewer}>{children}</ViewerContext>;
}

/** 画面を見ている人を取得する。 */
export function useViewer(): Viewer {
  return use(ViewerContext);
}

/**
 * ログイン中の本人を取得する。
 * 経路の`staticData.access`を`user`か`admin`にした画面だけで使う。
 */
export function useViewerUser(): ViewerUser {
  const viewer = useViewer();
  if (viewer.status !== "user") throw new Error("This screen requires a signed-in user");
  return viewer.user;
}

// --------------------------------------------------

function useSessionViewer(): Viewer {
  const { data, isPending, isRefetching, error, refetch } = authClient.useSession();
  // 未ログインでは、タブに戻って取り直す間も`isPending`になるため、確かめた結果を保つ。
  const [isGuest, setIsGuest] = useState(false);
  const isNowGuest = isPending || error ? isGuest : data === null;
  if (isNowGuest !== isGuest) setIsGuest(isNowGuest);

  if (data) {
    const { id, name, role, profileStatus } = data.user;
    return {
      status: "user",
      user: {
        userId: id,
        name,
        isAppAdmin: (role ?? "").split(",").includes(APP_ADMIN_ROLE),
        isClosed: profileStatus === "CLOSED",
      },
    };
  }
  if (isNowGuest) return { status: "guest" };
  if (!error) return { status: "loading" };
  return {
    status: "failed",
    // 応答を受け取れなかった失敗には、状態コードがない。
    error: error.status ? new AuthError(error) : new ConnectionError(error.message),
    isReloading: isRefetching,
    reload: () => void refetch(),
  };
}
