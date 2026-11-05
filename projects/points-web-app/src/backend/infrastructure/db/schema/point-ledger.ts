import { type SQL, sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { EVALUATION_RESULT_KINDS } from "../../../domain/points/evaluation-result";
import {
  DISTRIBUTION_ENTRY_TYPES,
  EVALUATION_MONTH_ENTRY_TYPES,
  EXCHANGE_AMOUNT_BASES,
  LEDGER_ENTRY_TYPES,
  RECIPIENT_TYPES,
  RESOLUTION_RESULTS,
} from "../../../domain/points/point-ledger-entry";
import { amount } from "../columns/amount-column";
import { isBooleanInteger, isJsonArray, isOneOf } from "../columns/column-checks";
import { user } from "./auth";
import { correctionTrigger } from "./correction-trigger";
import { evaluationCriterion } from "./evaluation-criterion";
import { monthlyEvaluationSettingVersion } from "./monthly-evaluation-setting";

/**
 * ポイントの増減を伴う全操作の行を追記するポイント増減履歴。
 * 確定した入力・金額・参照は変えず、更新してよいのは`user_id`と初回行の受領情報・`version`だけとする。
 * 行どうしの参照は外部キーにするため、batchでは初回行・親の行を先に挿入する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント増減履歴と集計値の保存
 */
export const pointLedgerEntry = sqliteTable(
  "point_ledger_entry",
  {
    id: text("id").primaryKey(),
    entryType: text("entry_type", { enum: LEDGER_ENTRY_TYPES }).notNull(),
    isCorrection: integer("is_correction", { mode: "boolean" }).notNull().default(false),
    evaluationCriterionId: text("evaluation_criterion_id")
      .notNull()
      .references(() => evaluationCriterion.id, { onDelete: "restrict" }),
    deltaAmount: amount("delta_amount").notNull(),
    affectsEvaluationTotal: integer("affects_evaluation_total", { mode: "boolean" }).notNull(),
    evaluationMonth: text("evaluation_month"),
    evaluationAt: text("evaluation_at"),
    createdAt: integer("created_at").notNull(),
    originLedgerEntryId: text("origin_ledger_entry_id")
      .notNull()
      .references((): AnySQLiteColumn => pointLedgerEntry.id),
    targetLedgerEntryId: text("target_ledger_entry_id")
      .notNull()
      .references((): AnySQLiteColumn => pointLedgerEntry.id),
    previousLedgerEntryId: text("previous_ledger_entry_id").references(
      (): AnySQLiteColumn => pointLedgerEntry.id,
    ),
    parentLedgerEntryId: text("parent_ledger_entry_id").references(
      (): AnySQLiteColumn => pointLedgerEntry.id,
    ),
    substitutionSourceLedgerEntryId: text("substitution_source_ledger_entry_id").references(
      (): AnySQLiteColumn => pointLedgerEntry.id,
    ),
    correctionTriggerId: text("correction_trigger_id").references(() => correctionTrigger.id, {
      onDelete: "restrict",
    }),
    monthlyEvaluationSettingVersionId: text("monthly_evaluation_setting_version_id").references(
      () => monthlyEvaluationSettingVersion.id,
      { onDelete: "restrict" },
    ),
    recipientKey: text("recipient_key"),
    userId: text("user_id").references(() => user.id),
    recipientType: text("recipient_type", { enum: RECIPIENT_TYPES }),
    recipientProfileUrls: text("recipient_profile_urls", { mode: "json" }).$type<string[]>(),
    recipientAccountsOrigin: text("recipient_accounts_origin"),
    recipientAccountsUserId: text("recipient_accounts_user_id"),
    recipientProvider: text("recipient_provider"),
    recipientProviderAccountId: text("recipient_provider_account_id"),
    recipientProviderUsername: text("recipient_provider_username"),
    resolutionResult: text("resolution_result", { enum: RESOLUTION_RESULTS }),
    resolvedAccountsOrigin: text("resolved_accounts_origin"),
    resolvedAccountsUserId: text("resolved_accounts_user_id"),
    resolvedAt: integer("resolved_at"),
    receivedAt: integer("received_at"),
    receiptAccountsOrigin: text("receipt_accounts_origin"),
    receiptAccountsUserId: text("receipt_accounts_user_id"),
    receiptRequestId: text("receipt_request_id"),
    receiptRepresentativeLedgerEntryId: text("receipt_representative_ledger_entry_id").references(
      (): AnySQLiteColumn => pointLedgerEntry.id,
    ),
    receiptLastLedgerEntryId: text("receipt_last_ledger_entry_id").references(
      (): AnySQLiteColumn => pointLedgerEntry.id,
    ),
    version: integer("version").notNull().default(1),
    actorUserId: text("actor_user_id").references(() => user.id),
    requestId: text("request_id"),
    idempotencyKey: text("idempotency_key"),
    inputRowNumber: integer("input_row_number"),
    memo: text("memo"),
    exchangeAmountBasis: text("exchange_amount_basis", { enum: EXCHANGE_AMOUNT_BASES }),
    exchangeInputAmount: amount("exchange_input_amount"),
    settlementClientId: text("settlement_client_id"),
  },
  (table) => [
    uniqueIndex("point_ledger_entry_calculation_uidx").on(
      table.originLedgerEntryId,
      emptyIfNull(table.correctionTriggerId),
      emptyIfNull(table.monthlyEvaluationSettingVersionId),
      emptyIfNull(table.parentLedgerEntryId),
      emptyIfNull(table.substitutionSourceLedgerEntryId),
      table.entryType,
      emptyIfNull(table.recipientKey),
      table.evaluationCriterionId,
      emptyIfNull(table.evaluationMonth),
      table.affectsEvaluationTotal,
    ),
    // 付与先の軸と元評価の組ごとに、代用評価の組を1つにする。
    uniqueIndex("point_ledger_entry_substitution_initial_uidx")
      .on(table.evaluationCriterionId, table.substitutionSourceLedgerEntryId, table.recipientKey)
      .where(sql`${table.entryType} = 'SUBSTITUTION_EVALUATION' AND ${table.isCorrection} = 0`),
    // 値のない行を索引に入れず、書き込む索引の行を減らす。
    // 列のどれかがNULLの行は一意索引でも重複とみなされないため、部分一意にしても意味は変わらない。
    uniqueIndex("point_ledger_entry_input_row_uidx")
      .on(table.actorUserId, table.idempotencyKey, table.inputRowNumber)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    uniqueIndex("point_ledger_entry_previous_uidx")
      .on(table.previousLedgerEntryId)
      .where(sql`${table.previousLedgerEntryId} IS NOT NULL`),
    index("point_ledger_entry_target_idx").on(table.targetLedgerEntryId),
    index("point_ledger_entry_origin_idx").on(table.originLedgerEntryId),
    index("point_ledger_entry_parent_idx").on(table.parentLedgerEntryId),
    // 契機ごと・軸ごとに、訂正の行を引く。
    index("point_ledger_entry_correction_trigger_idx")
      .on(table.correctionTriggerId, table.evaluationCriterionId)
      .where(sql`${table.correctionTriggerId} IS NOT NULL`),
    // 元評価を代用元にした代用評価の行を引く。
    index("point_ledger_entry_substitution_source_idx")
      .on(table.substitutionSourceLedgerEntryId)
      .where(sql`${table.substitutionSourceLedgerEntryId} IS NOT NULL`),
    // 元取引の初回行を位置の順に引き、位置と確定の順の逆転を確かめる。
    index("point_ledger_entry_origin_position_idx")
      .on(table.createdAt, table.id)
      .where(isOriginInitialEntry(table)),
    index("point_ledger_entry_user_created_at_idx").on(table.userId, table.createdAt),
    index("point_ledger_entry_unclaimed_criterion_month_idx")
      .on(table.evaluationCriterionId, table.evaluationMonth)
      .where(
        sql`${table.receivedAt} IS NULL AND ${table.recipientKey} IS NOT NULL AND ${table.id} = ${table.targetLedgerEntryId}`,
      ),
    // 受領で、受取先キーが一致する未受領の対象の初回行を引く。
    index("point_ledger_entry_unclaimed_recipient_idx")
      .on(table.recipientKey)
      .where(
        sql`${table.receivedAt} IS NULL AND ${table.recipientKey} IS NOT NULL AND ${table.id} = ${table.targetLedgerEntryId}`,
      ),
    // 受領の契機の掃き出しで、同じ受領で受け取った対象の初回行を引く。
    index("point_ledger_entry_receipt_representative_idx")
      .on(table.receiptRepresentativeLedgerEntryId)
      .where(sql`${table.receiptRepresentativeLedgerEntryId} IS NOT NULL`),
    index("point_ledger_entry_criterion_month_idx").on(
      table.evaluationCriterionId,
      table.evaluationMonth,
    ),
    index("point_ledger_entry_actor_idx")
      .on(table.actorUserId)
      .where(sql`${table.actorUserId} IS NOT NULL`),
    index("point_ledger_entry_request_idx")
      .on(table.requestId)
      .where(sql`${table.requestId} IS NOT NULL`),
    // 分配の重みの計算で、本人が決まっていない宛先への評価の行と、元取引の位置より後の評価の行を引く。
    index("point_ledger_entry_unclaimed_evaluation_recipient_idx")
      .on(table.evaluationCriterionId, table.recipientKey)
      .where(sql`${table.userId} IS NULL AND ${table.affectsEvaluationTotal} = 1`),
    index("point_ledger_entry_evaluation_created_at_idx")
      .on(table.evaluationCriterionId, table.createdAt)
      .where(sql`${table.affectsEvaluationTotal} = 1`),
    // 分配の重みの計算で、計算の文脈の時刻より後に本人が受領した宛先の初回行を引き、受領前の宛先へ戻す。
    index("point_ledger_entry_received_destination_idx")
      .on(table.evaluationCriterionId, table.receivedAt)
      .where(
        sql`${table.receivedAt} IS NOT NULL AND ${table.recipientKey} NOT LIKE 'USER:%' AND ${table.affectsEvaluationTotal} = 1`,
      ),
    // 評価結果一覧で、評価軸の直接評価・代用評価の初回行を登録日時・IDの新しい順に引く。
    // 訂正で作った初回行も一覧に含めるため、訂正かどうかでは絞らない。
    index("point_ledger_entry_evaluation_result_idx")
      .on(table.evaluationCriterionId, table.createdAt, table.id)
      .where(isEvaluationResultEntry(table)),
    check("point_ledger_entry_entry_type_check", isOneOf(table.entryType, LEDGER_ENTRY_TYPES)),
    check("point_ledger_entry_is_correction_check", isBooleanInteger(table.isCorrection)),
    // 訂正の処理が書いた行だけが、訂正の契機を持つ。
    check(
      "point_ledger_entry_correction_trigger_check",
      sql`(${table.isCorrection} = 1) = (${table.correctionTriggerId} IS NOT NULL)`,
    ),
    check(
      "point_ledger_entry_affects_evaluation_total_check",
      isBooleanInteger(table.affectsEvaluationTotal),
    ),
    check("point_ledger_entry_recipient_type_check", isOneOf(table.recipientType, RECIPIENT_TYPES)),
    check(
      "point_ledger_entry_resolution_result_check",
      isOneOf(table.resolutionResult, RESOLUTION_RESULTS),
    ),
    check(
      "point_ledger_entry_exchange_amount_basis_check",
      isOneOf(table.exchangeAmountBasis, EXCHANGE_AMOUNT_BASES),
    ),
    check(
      "point_ledger_entry_recipient_profile_urls_check",
      sql`${isJsonArray(table.recipientProfileUrls)} AND json_array_length(${table.recipientProfileUrls}) BETWEEN 1 AND 5`,
    ),
    check(
      "point_ledger_entry_previous_check",
      sql`(${table.targetLedgerEntryId} = ${table.id}) = (${table.previousLedgerEntryId} IS NULL)`,
    ),
    check(
      "point_ledger_entry_evaluation_month_check",
      sql`NOT (${isOneOf(table.entryType, EVALUATION_MONTH_ENTRY_TYPES)}) OR ${table.evaluationMonth} IS NOT NULL`,
    ),
    check(
      "point_ledger_entry_parent_check",
      sql`NOT (${isOneOf(table.entryType, DISTRIBUTION_ENTRY_TYPES)}) OR ${table.parentLedgerEntryId} IS NOT NULL`,
    ),
    // 宛先の各列は、その列を使う種類のときだけ値を持つ。
    check(
      "point_ledger_entry_recipient_check",
      sql.join(
        [
          sql`(${table.recipientProfileUrls} IS NOT NULL) = (${table.recipientType} IS 'URL')`,
          sql`(${table.recipientAccountsOrigin} IS NOT NULL) = (${table.recipientType} IS 'ACCOUNTS_USER')`,
          sql`(${table.recipientAccountsUserId} IS NOT NULL) = (${table.recipientType} IS 'ACCOUNTS_USER')`,
          sql`(${table.recipientProvider} IS NOT NULL) = (${table.recipientType} IS 'PROVIDER_ACCOUNT' OR ${table.recipientType} IS 'PROVIDER_USERNAME')`,
          sql`(${table.recipientProviderAccountId} IS NOT NULL) = (${table.recipientType} IS 'PROVIDER_ACCOUNT')`,
          sql`(${table.recipientProviderUsername} IS NOT NULL) = (${table.recipientType} IS 'PROVIDER_USERNAME')`,
        ],
        sql` AND `,
      ),
    ),
  ],
);

/**
 * 本人と評価軸の組ごとの、残高と累計評価額。
 * 本人へ初めて反映するときに、額が0でも行を作る。
 * Workerが計算した最終値を、ポイント増減履歴と同じbatchで保存する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 */
export const pointAccount = sqliteTable(
  "point_account",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    evaluationCriterionId: text("evaluation_criterion_id")
      .notNull()
      .references(() => evaluationCriterion.id, { onDelete: "restrict" }),
    balance: amount("balance")
      .notNull()
      .default(sql`'0'`),
    evaluationTotal: amount("evaluation_total")
      .notNull()
      .default(sql`'0'`),
    version: integer("version").notNull().default(1),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.evaluationCriterionId] }),
    index("point_account_criterion_idx").on(table.evaluationCriterionId),
  ],
);

/**
 * 本人と評価軸の組ごとの、残高と累計評価額の公開範囲。
 * 行がなければ、両方とも非公開とする。
 * 評価軸の削除では一緒に削除し、退会では本人の行を削除する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#公開する情報と画面の構成
 */
export const pointAmountVisibility = sqliteTable(
  "point_amount_visibility",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    evaluationCriterionId: text("evaluation_criterion_id")
      .notNull()
      .references(() => evaluationCriterion.id, { onDelete: "cascade" }),
    isBalancePublic: integer("is_balance_public", { mode: "boolean" }).notNull().default(false),
    isEvaluationTotalPublic: integer("is_evaluation_total_public", { mode: "boolean" })
      .notNull()
      .default(false),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.evaluationCriterionId] }),
    check(
      "point_amount_visibility_is_balance_public_check",
      isBooleanInteger(table.isBalancePublic),
    ),
    check(
      "point_amount_visibility_is_evaluation_total_public_check",
      isBooleanInteger(table.isEvaluationTotalPublic),
    ),
  ],
);

// --------------------------------------------------

/**
 * `NULL`を空文字列にして、`NULL`を取り得る列も一意索引で比べられるようにする式。
 * drizzle-kit 0.31.11は索引の式をカンマで分けて保存するため、`ifnull(列, '')`と同じ意味をカンマのない`CASE`で書く。
 */
function emptyIfNull(column: AnySQLiteColumn): SQL {
  return sql`CASE WHEN ${column} IS NULL THEN '' ELSE ${column} END`;
}

/**
 * 元取引の初回行の条件。
 * 部分索引と、その索引を使う問い合わせで同じ式にする。
 * @see ../repositories/d1-ledger-position-queries.ts
 */
export function isOriginInitialEntry(
  entry: Record<"id" | "originLedgerEntryId", AnySQLiteColumn>,
): SQL {
  return sql`${entry.id} = ${entry.originLedgerEntryId}`;
}

/**
 * 評価結果一覧に出す、直接評価・代用評価の初回行の条件。
 * 部分索引と、その索引を使う問い合わせで同じ式にする。
 * 部分索引の条件と文で一致させるため、種別は引数にせず、コードの定数として文に書く。
 * @see ../repositories/d1-evaluation-result-repository.ts
 */
export function isEvaluationResultEntry(
  entry: Record<"entryType" | "id" | "targetLedgerEntryId", AnySQLiteColumn>,
): SQL {
  return sql`${entry.entryType} IN (${sql.raw(
    EVALUATION_RESULT_KINDS.map((kind) => `'${kind}'`).join(", "),
  )}) AND ${entry.id} = ${entry.targetLedgerEntryId}`;
}
