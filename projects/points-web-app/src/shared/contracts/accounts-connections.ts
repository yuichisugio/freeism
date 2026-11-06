/**
 * 利用者が連携先として選ぶ、接続先Accountsの表示。
 * 全体管理者には、Client IDと登録用の情報を加えて返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1accounts-connections
 */
export interface AccountsConnection {
  id: string;
  origin: string;
  displayName: string;
  status: "PENDING_CLIENT_REGISTRATION" | "ACTIVE" | "WITHDRAWN";
  version: number;
  createdAt: string;
  updatedAt: string;
}
