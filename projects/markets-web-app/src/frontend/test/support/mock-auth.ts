import { HttpResponse } from "msw/http";

import { type ApiCall, mockApi, mockRoute, pageResponse } from "./mock-api.ts";

/** ログイン中のアカウント。 */
export interface MockAccount {
  userId: string;
  name: string;
  role?: "user" | "appAdmin";
  profileStatus?: "ACTIVE" | "CLOSED";
  /** ログインの期限が切れているか。切り替えようとすると失敗する。 */
  isExpired?: boolean;
}

/** Better Authの状態と、受け取った要求。 */
export interface MockAuth {
  /** 残っているログイン。 */
  accounts: MockAccount[];
  currentUserId: string | null;
  signIns: ApiCall[];
}

/**
 * Better Authを、ログインの状態を持つ偽物に置き換える。
 * 最初のアカウントを現在の本人とし、省くと未ログインにする。
 * 共通ヘッダーが取得する通知は、未読0件とする。件数を変えるときは、後から`mockApi()`で置き換える。
 */
export function mockAuth({
  accounts = [],
  currentUserId = accounts[0]?.userId ?? null,
}: { accounts?: MockAccount[]; currentUserId?: string | null } = {}): MockAuth {
  const auth: MockAuth = { accounts: [...accounts], currentUserId, signIns: [] };
  const findByToken = (token: unknown) =>
    auth.accounts.find(({ userId }) => `token-${userId}` === token);
  const remove = (token: unknown) => {
    const account = findByToken(token);
    auth.accounts = auth.accounts.filter((other) => other !== account);
    if (account?.userId === auth.currentUserId) auth.currentUserId = null;
  };

  mockRoute("GET", "/api/auth/get-session", () => {
    const current = auth.accounts.find(({ userId }) => userId === auth.currentUserId);
    return HttpResponse.json(current ? toSession(current) : null);
  });
  mockRoute("GET", "/api/auth/multi-session/list-device-sessions", () =>
    HttpResponse.json(auth.accounts.map(toSession)),
  );
  mockRoute("POST", "/api/auth/multi-session/set-active", ({ body }) => {
    const account = findByToken((body as { sessionToken: string }).sessionToken);
    if (!account || account.isExpired) {
      return HttpResponse.json(
        { code: "INVALID_SESSION_TOKEN", message: "Invalid session token" },
        { status: 401 },
      );
    }
    auth.currentUserId = account.userId;
    return HttpResponse.json(toSession(account));
  });
  mockRoute("POST", "/api/auth/multi-session/revoke", ({ body }) => {
    if (auth.currentUserId === null) return new HttpResponse(null, { status: 401 });
    remove((body as { sessionToken: string }).sessionToken);
    return HttpResponse.json({ status: true });
  });
  mockRoute("POST", "/api/auth/revoke-session", ({ body }) => {
    remove((body as { token: string }).token);
    return HttpResponse.json({ status: true });
  });
  mockRoute("POST", "/api/auth/sign-out", () => {
    auth.accounts = [];
    auth.currentUserId = null;
    return HttpResponse.json({ success: true });
  });
  auth.signIns = mockRoute("POST", "/api/auth/sign-in/social", () =>
    HttpResponse.json({ url: "https://provider.example/authorize", redirect: true }),
  );
  mockApi("QUERY", "/me/notifications", () => pageResponse([], { unreadCount: 0 }));
  return auth;
}

function toSession({ userId, name, role = "user", profileStatus = "ACTIVE" }: MockAccount) {
  const now = "2026-01-01T00:00:00.000Z";
  return {
    session: {
      id: `session-${userId}`,
      token: `token-${userId}`,
      userId,
      expiresAt: "2099-01-01T00:00:00.000Z",
      createdAt: now,
      updatedAt: now,
    },
    user: {
      id: userId,
      name,
      email: `${userId}@example.com`,
      emailVerified: true,
      role,
      profileStatus,
      createdAt: now,
      updatedAt: now,
    },
  };
}
