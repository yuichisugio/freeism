import { and, desc, eq, exists, isNull, lte, notExists, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";

import {
  IDEMPOTENCY_RESULT_TTL_MS,
  type IdempotencyResult,
} from "../../../domain/idempotency/idempotency-result";
import { isNotNullViolation } from "../d1-errors";
import { user } from "../schema/auth";
import {
  autoDistributionSettingVersion,
  autoDistributionTargetVersion,
} from "../schema/auto-distribution-setting";
import { correctionTrigger } from "../schema/correction-trigger";
import { idempotencyResult } from "../schema/idempotency-result";
import { ledgerFollowUp } from "../schema/ledger-follow-up";
import { pointLedgerEntry } from "../schema/point-ledger";
import { saveIdempotencyResultQueries } from "./d1-idempotency-result-repository";

/**
 * 分配などの続きが残る操作の確定結果と、続きを進める元取引の登録を、操作本体と同じ`db.batch()`へ入れる文を返す。
 * 結果は、呼び出し側が`followUpPending: true`で作ったものとし、`data`はそのまま保存する。
 * 続きの行は、全段階を確定した回の`finishLedgerFollowUpQueries`で消す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ../../../usecases/distribution/advance-distribution.worker.test.ts
 */
export function startLedgerFollowUpQueries(
  db: DrizzleD1Database,
  {
    result,
    originLedgerEntryIds,
  }: { result: IdempotencyResult; originLedgerEntryIds: readonly [string, ...string[]] },
): [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] {
  return [
    ...saveIdempotencyResultQueries(db, result),
    ...registerLedgerFollowUpQueries(db, {
      idempotencyResultId: result.id,
      originLedgerEntryIds,
      registeredAt: result.createdAt,
    }),
  ];
}

/**
 * 保存済みか同じbatchで保存する冪等性の結果へ、続きを進める元取引を登録する文を返す。
 * 続きの行の配る軸・反映区分・基準時刻は、元取引の初回行から写すため、初回行は保存済みか、同じbatchのこの文より前で挿入する。
 * 複数の単位で確定する操作は、次の単位の確定で、`progressIdempotencyResultQueries`と同じbatchへ入れる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../usecases/distribution/continue-follow-ups.worker.test.ts
 */
export function registerLedgerFollowUpQueries(
  db: DrizzleD1Database,
  registration: FollowUpRegistration,
) {
  return [db.insert(ledgerFollowUp).select(followUpOriginsOf(db, registration))] as const;
}

/**
 * 1人の受取人の自動分配を始める元取引（譲渡・直接評価）を、受取人に確定の時刻で有効な自動分配の設定があるときだけ登録する文を返す。
 * 有効な設定は、受取人の`registeredAt`以下で最新の設定のバージョンが有効で、登録パッケージが1件以上あることとし、分配の配り手の設定の読み出しと同じ条件にする。
 * 設定のない元取引は分配の行を作らないため、続きを登録しない。
 * 文は登録した元取引のIDを返し、batchの結果の行の有無で登録したかが分かる。
 * 登録しなかった結果の続きを終えるため、同じbatchの最後に`finishIdempotencyResultQueries`を入れる。
 * 代用評価の組のように複数の根を持つ元取引には使わず、`registerLedgerFollowUpQueries`で登録する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../http/routes/transfer-routes.worker.test.ts
 */
export function registerRecipientFollowUpQuery(
  db: DrizzleD1Database,
  {
    recipientUserId,
    ...registration
  }: FollowUpRegistration & { recipientUserId: string | AnySQLiteColumn },
) {
  return db
    .insert(ledgerFollowUp)
    .select(
      followUpOriginsOf(
        db,
        registration,
        autoDistributionEnabledAt(db, recipientUserId, registration.registeredAt),
      ),
    )
    .returning({ originLedgerEntryId: ledgerFollowUp.originLedgerEntryId });
}

/**
 * 指定した本人のうち、時刻`at`で有効な自動分配の設定を持つ本人のIDを選ぶ問い合わせを返す。
 * 条件は、`registerRecipientFollowUpQuery`が続きを登録する条件と同じとする。
 * 行順に確定するCSVと直接評価が、確定の単位を分配を始める行で閉じるために、確定の直前の読み出しのbatchへ入れる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#検証確認確定
 */
export function distributingUsersQuery(
  db: DrizzleD1Database,
  userIds: readonly string[],
  at: number,
) {
  return db
    .select({ id: user.id })
    .from(user)
    .where(
      and(
        sql`${user.id} IN (SELECT value FROM json_each(${JSON.stringify(userIds)}))`,
        autoDistributionEnabledAt(db, user.id, at),
      ),
    );
}

/**
 * 確定の単位にまとめた、分配を始めない行の受取人に、確定の時刻`at`で有効な自動分配の設定ができていれば、batch全体を取り消す文を返す。
 * 単位の最初の初回行`ledgerEntryId`の`version`をNULLにし、NOT NULLの違反で取り消す。
 * 取り消しの理由は`isDistributionSettingChanged`で見分ける。
 * 受取人がなければ文を返さない。
 * 初回行の挿入より後に入れる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#検証確認確定
 */
export function distributionNotStartedGuardQueries(
  db: DrizzleD1Database,
  {
    ledgerEntryId,
    recipientUserIds,
    at,
  }: { ledgerEntryId: string; recipientUserIds: readonly string[]; at: number },
): BatchItem<"sqlite">[] {
  if (recipientUserIds.length === 0) return [];
  return [
    db
      .update(pointLedgerEntry)
      .set({ version: sql`NULL` })
      .where(
        and(
          eq(pointLedgerEntry.id, ledgerEntryId),
          exists(distributingUsersQuery(db, recipientUserIds, at)),
        ),
      ),
  ];
}

/**
 * 確定の単位にまとめた受取人の自動分配の設定が読んだ後に有効になったために、確定のbatchが取り消されたかを判定する。
 */
export function isDistributionSettingChanged(error: unknown): boolean {
  return isNotNullViolation(error, "point_ledger_entry.version");
}

/**
 * 元取引の全段階を確定した回に、同じ`db.batch()`へ入れる文を返す。
 * 元取引の続きの行を消し、`finishIdempotencyResultQueries`で結果の残りを判定する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ../../../usecases/distribution/continue-follow-ups.worker.test.ts
 */
export function finishLedgerFollowUpQueries(
  db: DrizzleD1Database,
  {
    originLedgerEntryId,
    idempotencyResultId,
    completedAt,
  }: { originLedgerEntryId: string; idempotencyResultId: string; completedAt: number },
) {
  return [
    db.delete(ledgerFollowUp).where(eq(ledgerFollowUp.originLedgerEntryId, originLedgerEntryId)),
    ...finishIdempotencyResultQueries(db, { idempotencyResultId, completedAt }),
  ] as const;
}

/**
 * 結果の続きか訂正の契機を終えた回に、同じ`db.batch()`の最後へ入れる文を返す。
 * 同じ結果に残る続きも未完了の訂正の契機もなければ、結果の`follow_up_pending`を0にする。
 * 要求本文にも残りの件がない結果（`input_pending = 0`）だけを完了にし、完了から24時間の期限を付ける。
 * 完了にする結果の`data`に`completion`があれば`COMPLETED`へ書き換え、ない操作（フォームの譲渡）では足さない。
 * 続きの行の削除と契機の完了は、同じbatchのこの文より前に入れる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export function finishIdempotencyResultQueries(
  db: DrizzleD1Database,
  { idempotencyResultId, completedAt }: { idempotencyResultId: string; completedAt: number },
) {
  const inputCompleted = sql`${idempotencyResult.inputPending} = 0`;
  return [
    db
      .update(idempotencyResult)
      .set({
        followUpPending: false,
        expiresAt: sql`CASE WHEN ${inputCompleted} THEN ${completedAt + IDEMPOTENCY_RESULT_TTL_MS} END`,
        resultBody: sql`CASE WHEN ${inputCompleted} THEN json_replace(${idempotencyResult.resultBody}, '$.completion', 'COMPLETED') ELSE ${idempotencyResult.resultBody} END`,
      })
      .where(
        and(
          eq(idempotencyResult.id, idempotencyResultId),
          notExists(
            db
              .select({ originLedgerEntryId: ledgerFollowUp.originLedgerEntryId })
              .from(ledgerFollowUp)
              .where(eq(ledgerFollowUp.idempotencyResultId, idempotencyResultId)),
          ),
          notExists(
            db
              .select({ id: correctionTrigger.id })
              .from(correctionTrigger)
              .where(
                and(
                  eq(correctionTrigger.idempotencyResultId, idempotencyResultId),
                  isNull(correctionTrigger.completedAt),
                ),
              ),
          ),
        ),
      ),
  ] as const;
}

// --------------------------------------------------

/**
 * 続きを進める元取引の登録の内容。
 */
interface FollowUpRegistration {
  idempotencyResultId: string;
  originLedgerEntryIds: readonly [string, ...string[]];
  registeredAt: number;
}

/**
 * 続きの行に入れる、元取引の初回行から写した値を選ぶ問い合わせを返す。
 * `condition`を渡すと、その条件を満たす初回行だけを選ぶ。
 */
function followUpOriginsOf(
  db: DrizzleD1Database,
  { idempotencyResultId, originLedgerEntryIds, registeredAt }: FollowUpRegistration,
  condition?: SQL,
) {
  // 挿入の列は表の列の順に並べる。
  return db
    .select({
      originLedgerEntryId: pointLedgerEntry.id,
      idempotencyResultId: sql`${idempotencyResultId}`.as("idempotency_result_id"),
      evaluationCriterionId: pointLedgerEntry.evaluationCriterionId,
      affectsEvaluationTotal: pointLedgerEntry.affectsEvaluationTotal,
      referenceAt: pointLedgerEntry.createdAt,
      createdAt: sql`${registeredAt}`.as("created_at"),
    })
    .from(pointLedgerEntry)
    .where(
      and(
        sql`${pointLedgerEntry.id} IN (SELECT value FROM json_each(${JSON.stringify(originLedgerEntryIds)}))`,
        condition,
      ),
    );
}

/**
 * 本人に、時刻`at`以下で最新の自動分配の設定のバージョンがあり、そのバージョンが有効で登録パッケージを1件以上持つ条件。
 */
function autoDistributionEnabledAt(
  db: DrizzleD1Database,
  userId: string | AnySQLiteColumn,
  at: number,
): SQL {
  // 索引`(user_id, effective_at)`で、基準時刻以下の最新の1件だけを探す。
  const effective = alias(autoDistributionSettingVersion, "effective");
  const effectiveVersionId = db
    .select({ id: effective.id })
    .from(effective)
    .where(and(eq(effective.userId, userId), lte(effective.effectiveAt, at)))
    .orderBy(desc(effective.effectiveAt))
    .limit(1);
  return exists(
    db
      .select({ id: autoDistributionSettingVersion.id })
      .from(autoDistributionSettingVersion)
      .innerJoin(
        autoDistributionTargetVersion,
        eq(
          autoDistributionTargetVersion.autoDistributionSettingVersionId,
          autoDistributionSettingVersion.id,
        ),
      )
      .where(
        and(
          eq(autoDistributionSettingVersion.id, effectiveVersionId),
          sql`${autoDistributionSettingVersion.enabled} = 1`,
        ),
      ),
  );
}
