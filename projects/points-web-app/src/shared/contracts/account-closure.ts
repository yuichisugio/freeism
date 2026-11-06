/**
 * 退会の確認の結果。
 * `closable`は、操作できる最後の全体管理者でなく退会できるかとする。
 * `adminMemberships`は、退会で解除する管理者所属とし、全体管理者（`APP`）は対象のIDと名前を持たない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開のapi
 */
export interface AccountClosurePreview {
  closable: boolean;
  adminMemberships: {
    targetType: "APP" | "EVALUATION_CRITERION" | "POINT_PACKAGE" | "OAUTH_CLIENT";
    targetId: string | null;
    name: string | null;
  }[];
}

/**
 * 退会の確定の結果。
 */
export interface ClosedAccount {
  userId: string;
  pointsStatus: "CLOSED";
}
