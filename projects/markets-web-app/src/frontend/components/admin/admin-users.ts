import { keepPreviousData, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

import { APP_ADMIN_ROLE, USER_ROLE } from "../../../shared/contracts/auth.ts";
import { authClient, callAuth } from "../../auth/auth-client.ts";

const PAGE_SIZE = 20;

/** 理由を入力せずに停止したときに、Better Authが保存する文字列。 */
const NO_BAN_REASON = "No reason";

const ADMIN_USERS_KEY = ["auth", "admin-users"];

/** 管理者の画面に表示する利用者。 */
export interface AdminUser {
  userId: string;
  name: string;
  isAdmin: boolean;
  isClosed: boolean;
  isBanned: boolean;
  banReason: string | null;
}

/** 標準APIが返す利用者。Adminプラグインの型にない、Marketsの追加の項目を足す。 */
type StoredUser = Awaited<ReturnType<typeof fetchPage>>["users"][number] & {
  profileStatus?: string;
};

/** 一覧の種類ごとの、標準APIの絞り込み。 */
const LIST_FILTERS = {
  admins: { filterField: "role", filterValue: APP_ADMIN_ROLE },
  banned: { filterField: "banned", filterValue: true },
};

export type AdminUserList = keyof typeof LIST_FILTERS;

/**
 * 管理者か、停止中の利用者の一覧。登録の新しい順に並べる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理者とログインの停止
 */
export function adminUsersQuery(list: AdminUserList, page: number) {
  return queryOptions({
    queryKey: [...ADMIN_USERS_KEY, "list", list, page],
    queryFn: async () => {
      const { users, total } = await fetchPage(list, page);
      return {
        users: users.map(toAdminUser),
        meta: { page, hasPrevious: page > 1, hasNext: page * PAGE_SIZE < total },
      };
    },
    placeholderData: keepPreviousData,
  });
}

/** 利用者IDで指定した1人。 */
export function adminUserQuery(userId: string) {
  return queryOptions({
    queryKey: [...ADMIN_USERS_KEY, "user", userId],
    queryFn: async () =>
      toAdminUser(await callAuth(authClient.admin.getUser({ query: { id: userId } }))),
  });
}

/** 利用者への操作。 */
export interface UserOperation {
  type: "addAdmin" | "removeAdmin" | "ban" | "unban";
  user: AdminUser;
}

/** 利用者への操作を確定し、一覧と検索した1人を取り直す。 */
export function useUserOperation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ type, user: { userId }, reason }: UserOperation & { reason: string }) => {
      const { admin } = authClient;
      switch (type) {
        case "addAdmin":
          return callAuth(admin.setRole({ userId, role: APP_ADMIN_ROLE }));
        case "removeAdmin":
          return callAuth(admin.setRole({ userId, role: USER_ROLE }));
        case "ban":
          return callAuth(admin.banUser({ userId, banReason: reason.trim() || undefined }));
        case "unban":
          return callAuth(admin.unbanUser({ userId }));
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ADMIN_USERS_KEY }),
  });
}

// --------------------------------------------------

function fetchPage(list: AdminUserList, page: number) {
  return callAuth(
    authClient.admin.listUsers({
      query: {
        ...LIST_FILTERS[list],
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
        sortBy: "createdAt",
        sortDirection: "desc",
      },
    }),
  );
}

function toAdminUser(user: StoredUser): AdminUser {
  return {
    userId: user.id,
    name: user.name,
    isAdmin: user.role === APP_ADMIN_ROLE,
    isClosed: user.profileStatus === "CLOSED",
    isBanned: user.banned === true,
    banReason: user.banReason === NO_BAN_REASON ? null : (user.banReason ?? null),
  };
}
