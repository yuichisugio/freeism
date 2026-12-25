import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import { CORRECTION_TRIGGER_KINDS } from "../../../domain/corrections/correction-trigger";
import type { ClosureAxis } from "../../../domain/distribution/correction-closure";
import { isJsonArray, isOneOf } from "../columns/column-checks";
import { idempotencyResult } from "./idempotency-result";
import { monthlyEvaluationSettingVersion } from "./monthly-evaluation-setting";

/**
 * 過去の結果を訂正する契機と、その進み具合。
 * 契機の位置は`(reference_at, id)`とし、`reference_at`は月別設定のバージョンの`effective_at`か受領の時刻とする。
 * 受領の契機は、受領の代表の初回行`receipt_ledger_entry_id`と、閉包の種`seeds`（受領した対象の軸ごとの最初の元取引の位置）を持ち、段階1だけで終える。
 * 代表の初回行は、外部キーを付けずに一意にする。
 * 段階1（既存の位置の訂正）は、閉包（変わり得る軸と最初の位置）と掃き出しのカーソルで進め、終えたら`corrections_completed_at`を付ける。
 * 閉包は最初の続きで計算し、計算するまではNULLとする。
 * 段階2（新しい代用の組の作成）まで終えたら`completed_at`を付ける。
 * 段階2で根の多い組を回をまたいで作る間は、作り途中の組の元取引を`pending_group_origin_ledger_entry_id`に入れ、その組の分配を待たせる。
 * 訂正の行と履歴から参照するため、行は消さない。
 * 冪等性の結果は期限切れで消すため、消えたら`idempotency_result_id`をNULLにする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 */
export const correctionTrigger = sqliteTable(
  "correction_trigger",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: CORRECTION_TRIGGER_KINDS }).notNull(),
    monthlyEvaluationSettingVersionId: text("monthly_evaluation_setting_version_id").references(
      () => monthlyEvaluationSettingVersion.id,
      { onDelete: "restrict" },
    ),
    idempotencyResultId: text("idempotency_result_id").references(() => idempotencyResult.id, {
      onDelete: "set null",
    }),
    receiptLedgerEntryId: text("receipt_ledger_entry_id"),
    seeds: text("seeds", { mode: "json" }).$type<ClosureAxis[]>(),
    referenceAt: integer("reference_at").notNull(),
    closure: text("closure", { mode: "json" }).$type<ClosureAxis[]>(),
    sweepReferenceAt: integer("sweep_reference_at"),
    sweepOriginLedgerEntryId: text("sweep_origin_ledger_entry_id"),
    pendingGroupOriginLedgerEntryId: text("pending_group_origin_ledger_entry_id"),
    correctionsCompletedAt: integer("corrections_completed_at"),
    completedAt: integer("completed_at"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("correction_trigger_monthly_evaluation_setting_version_uidx").on(
      table.monthlyEvaluationSettingVersionId,
    ),
    uniqueIndex("correction_trigger_receipt_ledger_entry_uidx").on(table.receiptLedgerEntryId),
    // 未完了の契機を位置の順に進め、元取引の位置と比べる。
    index("correction_trigger_open_reference_at_idx")
      .on(table.referenceAt, table.id)
      .where(sql`${table.completedAt} IS NULL`),
    // 確定の位置の検査と受領の時刻を決める最大値は、完了した契機も含めて位置で引く。
    index("correction_trigger_reference_at_idx").on(table.referenceAt, table.id),
    // 再送で結果の契機を選ぶ。
    // 冪等性の結果を消すときの`SET NULL`でも引くため、完了した契機も含める。
    index("correction_trigger_idempotency_result_idx").on(table.idempotencyResultId),
    check("correction_trigger_kind_check", isOneOf(table.kind, CORRECTION_TRIGGER_KINDS)),
    check(
      "correction_trigger_monthly_evaluation_setting_version_check",
      sql`(${table.kind} = 'MONTHLY_EVALUATION_SETTING') = (${table.monthlyEvaluationSettingVersionId} IS NOT NULL)`,
    ),
    check(
      "correction_trigger_receipt_check",
      sql`(${table.kind} = 'RECEIPT') = (${table.receiptLedgerEntryId} IS NOT NULL AND ${table.seeds} IS NOT NULL)`,
    ),
    check("correction_trigger_seeds_check", isJsonArray(table.seeds)),
    check("correction_trigger_closure_check", isJsonArray(table.closure)),
    check(
      "correction_trigger_sweep_check",
      sql`(${table.sweepReferenceAt} IS NULL) = (${table.sweepOriginLedgerEntryId} IS NULL)`,
    ),
  ],
);
