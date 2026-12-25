import BigNumber from "bignumber.js";
import * as v from "valibot";

import {
  ANNOUNCEMENT_AUDIENCES,
  NOTIFICATION_TARGET_TYPES,
  NOTIFICATION_TYPES,
} from "../../../shared/schemas/notifications";
import type { IdempotencyOperation } from "../idempotency/idempotency-result";
import { formatAmount, parseAmount } from "../money/amount";
import type { NewLedgerEntry } from "../points/point-ledger-entry";

export { ANNOUNCEMENT_AUDIENCES, NOTIFICATION_TARGET_TYPES, NOTIFICATION_TYPES };

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export type NotificationTargetType = (typeof NOTIFICATION_TARGET_TYPES)[number];

export type AnnouncementAudience = (typeof ANNOUNCEMENT_AUDIENCES)[number];

/**
 * お知らせの言語ごとのタイトルと本文。
 * 入力のない言語のキーは持たない。
 */
export type AnnouncementContent = Partial<Record<"ja" | "en", { title: string; body: string }>>;

/**
 * ポイントの結果の通知の操作。
 * 再分配で受け取った人にも、分配を起こした元の操作で通知する。
 */
export const POINT_RESULT_OPERATIONS = [
  "DIRECT_EVALUATION",
  "SUBSTITUTION",
  "CORRECTION",
  "CLAIM",
  "TRANSFER",
  "EXCHANGE",
  "SETTLEMENT",
] as const;

export type PointResultOperation = (typeof POINT_RESULT_OPERATIONS)[number];

/**
 * 状態の変更の通知の、変更後の状態。
 */
export const TARGET_STATUSES = ["ACTIVE", "INACTIVE", "DELETED"] as const;

export type TargetStatus = (typeof TARGET_STATUSES)[number];

/**
 * 管理者の変更の通知の、権限の変更。
 */
export const ADMIN_ROLE_CHANGES = ["ADDED", "REMOVED"] as const;

export type AdminRoleChange = (typeof ADMIN_ROLE_CHANGES)[number];

/**
 * 1回の確定で本人が受けた、評価軸ごとの増減。
 * `amounts`は評価軸IDをキーとし、金額の十進数文字列を値とする。
 */
export interface PointResultDelta {
  userId: string;
  amounts: Record<string, string>;
}

// --------------------------------------------------

/**
 * 冪等性の操作から、ポイントの結果の通知の操作を返す。
 * 画面とCSVの確定は同じ操作とし、ポイントを増減しない操作は例外にする。
 * @see ./notification.test.ts
 */
export function pointResultOperationOf(operation: IdempotencyOperation): PointResultOperation {
  switch (operation) {
    case "DIRECT_EVALUATION_COMMIT":
    case "DIRECT_EVALUATION_CSV_COMMIT":
      return "DIRECT_EVALUATION";
    case "MONTHLY_EVALUATION_SETTING_COMMIT":
    case "MONTHLY_EVALUATION_SETTING_CSV_COMMIT":
      return "SUBSTITUTION";
    case "TRANSFER_COMMIT":
    case "TRANSFER_CSV_COMMIT":
      return "TRANSFER";
    case "EXCHANGE_COMMIT":
    case "EXCHANGE_CSV_COMMIT":
      return "EXCHANGE";
    case "CLAIM_COMMIT":
      return "CLAIM";
    case "SETTLEMENT_DEBIT":
      return "SETTLEMENT";
    default:
      throw new Error(`The operation does not change points: ${operation}`);
  }
}

/**
 * 1回の確定の行から、本人ごと・評価軸ごとの増減を合算する。
 * 本人未確定の宛先の行は除き、増減が0の評価軸と、すべての評価軸で0の本人も除く。
 * 本人と評価軸は、行に現れた順に並べる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 * @see ./notification.test.ts
 */
export function pointResultDeltasOf(
  entries: readonly Pick<NewLedgerEntry, "userId" | "evaluationCriterionId" | "deltaAmount">[],
): PointResultDelta[] {
  const sums = new Map<string, Map<string, BigNumber>>();
  for (const { userId, evaluationCriterionId, deltaAmount } of entries) {
    if (userId === undefined) continue;
    const amounts = sums.get(userId) ?? new Map<string, BigNumber>();
    amounts.set(
      evaluationCriterionId,
      (amounts.get(evaluationCriterionId) ?? new BigNumber(0)).plus(deltaAmount),
    );
    sums.set(userId, amounts);
  }
  return [...sums].flatMap(([userId, amounts]) => {
    const nonZero = [...amounts].filter(([, amount]) => !amount.isZero());
    if (nonZero.length === 0) return [];
    return [
      {
        userId,
        amounts: Object.fromEntries(nonZero.map(([id, amount]) => [id, formatAmount(amount)])),
      },
    ];
  });
}

/**
 * 確定の回ごとに追記した額を、評価軸ごとに合算する。
 * SQLiteでは34桁を正確に足せないため、読み出した後にBigNumberで足す。
 * @see ./notification.test.ts
 */
export function sumAmountParts(parts: readonly Record<string, string>[]): Record<string, string> {
  const sums = new Map<string, BigNumber>();
  for (const part of parts) {
    for (const [id, amount] of Object.entries(part)) {
      sums.set(id, (sums.get(id) ?? new BigNumber(0)).plus(parseAmount(amount)));
    }
  }
  return Object.fromEntries([...sums].map(([id, amount]) => [id, formatAmount(amount)]));
}

// --------------------------------------------------

/**
 * 通知の対象。
 * `name`は送信時に受信者が閲覧できた名前とし、閲覧できなければ`null`とする。
 * アプリ全体の対象は`id`も`null`とする。
 */
const targetSchema = v.object({
  type: v.picklist(NOTIFICATION_TARGET_TYPES),
  id: v.nullable(v.string()),
  name: v.nullable(v.string()),
});

/**
 * 通知の種類と、その種類の`payload`（`{targets, detail}`）の組。
 * ポイントの結果の`detail.amountParts`は、確定の回ごとの評価軸別の額を追記した配列とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
const storedNotificationSchema = v.variant("notificationType", [
  v.object({
    notificationType: v.literal("ANNOUNCEMENT"),
    payload: v.object({ targets: v.array(targetSchema), detail: v.null() }),
  }),
  v.object({
    notificationType: v.literal("POINT_RESULT"),
    payload: v.object({
      targets: v.array(targetSchema),
      detail: v.object({
        operation: v.picklist(POINT_RESULT_OPERATIONS),
        amountParts: v.array(v.record(v.string(), v.string())),
      }),
    }),
  }),
  v.object({
    notificationType: v.literal("ADMIN_ROLE_CHANGE"),
    payload: v.object({
      targets: v.array(targetSchema),
      detail: v.object({ change: v.picklist(ADMIN_ROLE_CHANGES) }),
    }),
  }),
  v.object({
    notificationType: v.literal("TARGET_STATUS_CHANGE"),
    payload: v.object({
      targets: v.array(targetSchema),
      detail: v.object({ status: v.picklist(TARGET_STATUSES) }),
    }),
  }),
]);

export type NotificationTarget = v.InferOutput<typeof targetSchema>;

/**
 * 保存した通知の1行。
 * `payload`はJSONを解析した値とする。
 */
export interface StoredNotification {
  id: string;
  notificationType: NotificationType;
  payload: unknown;
  readAt: number | null;
  createdAt: number;
}

/**
 * 通知の種類ごとの`detail`。
 * ポイントの結果は、回ごとの額を評価軸ごとに合算した`amounts`を持つ。
 */
type NotificationDetailOfType =
  | { notificationType: "ANNOUNCEMENT"; detail: null }
  | {
      notificationType: "POINT_RESULT";
      detail: { operation: PointResultOperation; amounts: Record<string, string> };
    }
  | { notificationType: "ADMIN_ROLE_CHANGE"; detail: { change: AdminRoleChange } }
  | { notificationType: "TARGET_STATUS_CHANGE"; detail: { status: TargetStatus } };

/**
 * 応答に使う通知の形。
 * 種類と`detail`の形を組で持つ。
 */
export type NotificationView = NotificationDetailOfType & {
  notificationId: string;
  targets: NotificationTarget[];
  readAt: number | null;
  createdAt: number;
};

/**
 * 保存した通知の行を検証し、応答に使う形にする。
 * 種類と`payload`の形が合わなければ例外にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 * @see ./notification.test.ts
 */
export function toNotificationView({
  id,
  readAt,
  createdAt,
  ...row
}: StoredNotification): NotificationView {
  const stored = v.parse(storedNotificationSchema, row);
  return {
    notificationId: id,
    targets: stored.payload.targets,
    readAt,
    createdAt,
    ...detailOf(stored),
  };
}

/**
 * 検証した通知の行から、種類と`detail`の組を返す。
 * ポイントの結果は、回ごとの額を評価軸ごとに合算する。
 */
function detailOf(
  stored: v.InferOutput<typeof storedNotificationSchema>,
): NotificationDetailOfType {
  switch (stored.notificationType) {
    case "POINT_RESULT":
      return {
        notificationType: stored.notificationType,
        detail: {
          operation: stored.payload.detail.operation,
          amounts: sumAmountParts(stored.payload.detail.amountParts),
        },
      };
    case "ANNOUNCEMENT":
      return { notificationType: stored.notificationType, detail: stored.payload.detail };
    case "ADMIN_ROLE_CHANGE":
      return { notificationType: stored.notificationType, detail: stored.payload.detail };
    case "TARGET_STATUS_CHANGE":
      return { notificationType: stored.notificationType, detail: stored.payload.detail };
  }
}
