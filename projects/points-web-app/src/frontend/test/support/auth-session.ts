import { http, HttpResponse } from "msw";

import { authClient } from "../../auth/auth-client";

/**
 * テストのログイン中の本人。
 */
export interface TestUser {
  id: string;
  name: string;
  role?: "user" | "appAdmin";
}

/**
 * Better Authの標準のセッションの応答を作る。
 */
function sessionBody(user: TestUser, token = `token-${user.id}`) {
  return {
    session: {
      id: `session-${user.id}`,
      token,
      userId: user.id,
      expiresAt: "2099-01-01T00:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    user: {
      id: user.id,
      name: user.name,
      email: `${user.id}@users.points.invalid`,
      emailVerified: false,
      image: null,
      role: user.role ?? "user",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  };
}

/**
 * Better Authのセッションの取得とログイン中のアカウントの一覧を、指定した本人の応答にするハンドラー。
 * 本人が`null`なら未ログインとし、一覧を省くと本人だけの一覧とする。
 */
export function authSessionHandlers(user: TestUser | null, deviceAccounts?: TestUser[]) {
  return [
    http.get("/api/auth/get-session", () => HttpResponse.json(user && sessionBody(user))),
    http.get("/api/auth/multi-session/list-device-sessions", () =>
      HttpResponse.json((deviceAccounts ?? (user ? [user] : [])).map((item) => sessionBody(item))),
    ),
  ];
}

/**
 * Better Authのクライアントが保持するセッションを捨て、今の応答で取り直す。
 * セッションはテストの間で共有するモジュールの状態のため、画面を描く前に呼ぶ。
 */
export function resetAuthSession(): void {
  // 標準のクライアントは、セッションの`session`を必ず持つ。
  const session = authClient.$store.atoms.session!;
  session.set({ ...session.get(), data: null, error: null, isPending: true });
  void session.get().refetch();
}
