import * as v from "valibot";

import { NOTIFICATION_TARGET_TYPES } from "../schemas/notifications";
import { successBodySchema } from "./success-body";

/**
 * 本人の管理者所属の1件。
 * 全体管理者（`APP`）は、対象のIDと名前を持たない。
 */
export const adminMembershipSchema = v.object({
  targetType: v.picklist(NOTIFICATION_TARGET_TYPES),
  targetId: v.nullable(v.string()),
  name: v.nullable(v.string()),
});

/**
 * 退会の確認の結果。
 * `closable`は、操作できる最後の全体管理者でなく退会できるかとする。
 * `adminMemberships`は、退会で解除する管理者所属とし、全体管理者（`APP`）は対象のIDと名前を持たない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開のapi
 */
const accountClosurePreviewSchema = v.object({
  closable: v.boolean(),
  adminMemberships: v.array(adminMembershipSchema),
});

/**
 * 退会の確認の結果の型。
 */
export type AccountClosurePreview = v.InferOutput<typeof accountClosurePreviewSchema>;

/**
 * 退会の確認の成功の本文。
 */
export const accountClosurePreviewBodySchema = v.pipe(
  successBodySchema(accountClosurePreviewSchema),
  v.metadata({ ref: "AccountClosurePreviewBody" }),
);

/**
 * 退会の確定の結果。
 */
const closedAccountSchema = v.object({ userId: v.string(), pointsStatus: v.literal("CLOSED") });

/**
 * 退会の確定の結果の型。
 */
export type ClosedAccount = v.InferOutput<typeof closedAccountSchema>;

/**
 * 退会の確定の成功の本文。
 */
export const closedAccountBodySchema = v.pipe(
  successBodySchema(closedAccountSchema),
  v.metadata({ ref: "ClosedAccountBody" }),
);
