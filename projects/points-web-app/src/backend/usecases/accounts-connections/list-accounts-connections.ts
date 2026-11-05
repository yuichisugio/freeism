import {
  ACCOUNTS_CONNECTION_STATUSES,
  type AccountsConnectionStatus,
} from "../../domain/accounts-connections/accounts-connection";
import type { AccountsConnectionRepository } from "../ports/accounts-connection-repository";
import type { UserRepository } from "../ports/user-repository";
import {
  type AccountsConnectionView,
  describeAccountsConnection,
  describeAccountsConnectionForAdmin,
} from "./accounts-connection-view";

/**
 * `appAdmin`以外が閲覧できる接続先の状態。
 */
const PUBLIC_STATUSES: readonly AccountsConnectionStatus[] = ["ACTIVE"];

/**
 * 接続先の一覧の1ページを、表示名・作成日時の昇順で返す。
 * `appAdmin`には全状態とClient ID・登録用の情報を返し、それ以外には利用可能な接続先だけを、それらを省いて返す。
 * `statuses`は絞り込む状態とし、省略時は閲覧できる全状態とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1accounts-connections
 * @see ../../http/routes/accounts-connection-routes.worker.test.ts
 */
export async function listAccountsConnections(
  {
    connections,
    users,
  }: { connections: AccountsConnectionRepository; users: Pick<UserRepository, "isAppAdmin"> },
  {
    viewerId,
    statuses,
    page,
    pageSize,
    appOrigin,
  }: {
    viewerId: string;
    statuses: readonly AccountsConnectionStatus[] | undefined;
    page: number;
    pageSize: number;
    appOrigin: string;
  },
): Promise<{
  views: AccountsConnectionView[];
  pageInfo: { page: number; pageSize: number; hasNext: boolean };
}> {
  const isAppAdmin = await users.isAppAdmin(viewerId);
  const visibleStatuses = isAppAdmin ? ACCOUNTS_CONNECTION_STATUSES : PUBLIC_STATUSES;
  const rows = await connections.listPage({
    statuses: (statuses ?? visibleStatuses).filter((status) => visibleStatuses.includes(status)),
    offset: (page - 1) * pageSize,
    limit: pageSize + 1,
  });
  return {
    views: rows
      .slice(0, pageSize)
      .map((row) =>
        isAppAdmin
          ? describeAccountsConnectionForAdmin(row, appOrigin)
          : describeAccountsConnection(row),
      ),
    pageInfo: { page, pageSize, hasNext: rows.length > pageSize },
  };
}
